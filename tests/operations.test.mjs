import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { lib, harness } from '../tools/harness.mjs';
import { platform } from '../tools/mock-platform.mjs';

test('India time observes the local date boundary and preserves noon, midnight and legacy clock values', () => {
  assert.equal(lib.displayClock_('00:05'), '12:05 am');
  assert.equal(lib.displayClock_('12:05'), '12:05 pm');
  assert.equal(lib.readClock_('12:05 a.m.'), '00:05');
  assert.equal(lib.readClock_('12 pm'), '12:00');
  assert.equal(lib.readClock_('9:05 PM'), '21:05');
  assert.equal(lib.readClock_('9:05'), '09:05');
  for (const value of [
    '1930',
    '19:30',
    '7.30 PM',
    '7 30p',
    '0730 p.m.',
    '７：３０ｐｍ',
    '19h30',
    '193O'
  ])
    assert.equal(lib.readClock_(value), '19:30', value);
  for (const value of ['25:30', '1360', '9:', '19:30 pm', 'nothing', '19:3', '00 pm'])
    assert.equal(lib.readClock_(value), null, value);
  assert.equal(lib.readClock_('midnight'), '00:00');
  assert.equal(lib.readClock_('noon'), '12:00');
  assert.equal(lib.readClock_('13:00 pm'), null);
  assert.equal(lib.legacyClock_('5:15 pm'), '17:15');
  assert.equal(lib.legacyClock_('17:15'), '17:15');
  assert.match(lib.indiaTimestamp_('2026-03-31T18:30:00Z'), /1 Apr 2026,? 12:00 am IST/);
  assert.match(lib.indiaTimestamp_('2026-04-01T06:30:00Z'), /1 Apr 2026,? 12:00 pm IST/);
  const message = lib.mailContent_(
    { url: 'https://example.org' },
    { kind: 'shortfall', date: '2026-04-01', used: 1, before: 0, after: -1 },
    { id: 'one', name: 'Staff' }
  );
  assert.match(message.body, /booking for 1 Apr 2026/);
  assert.match(message.body, /date=2026-04-01/);
});

test('manual jobs require both the active account and the executing account to be the owner', () => {
  const { ctx } = platform();
  const jobs = [
    lib.initialiseTimesheet,
    lib.backUpTimesheet,
    lib.verifyTimesheetRestore,
    lib.reviewTimesheetHistory,
    lib.importReviewedTimesheetHistory,
    lib.transferTimesheetHistory,
    lib.verifyTimesheetTransfer,
    lib.stageHistoricalFinancialYear,
    lib.importHistoricalFinancialYear,
    lib.verifyHistoricalFinancialYear
  ];
  for (const [active, effective] of [
    ['', ctx.owner],
    ['staff@example.org', ctx.owner],
    [ctx.owner, 'another@example.org']
  ]) {
    lib.Session = {
      getActiveUser: () => ({ getEmail: () => active }),
      getEffectiveUser: () => ({ getEmail: () => effective })
    };
    for (const job of jobs) assert.throws(() => job(), /configured Workspace owner/);
  }
});
test('account switching returns to the deployed timesheet and binds an open tab to its signed-in user', () => {
  const base = 'https://script.google.com/a/macros/example.org/s/release-123/exec';
  assert.equal(
    lib.accountReturn_(base, { employee: 'staff-one', date: '2026-05-01', next: 'elsewhere' }),
    base + '?employee=staff-one&date=2026-05-01'
  );
  assert.throws(() => lib.accountReturn_('https://example.org/app'), /web app URL/);
  assert.equal(
    lib.accountReturn_(base, { view: 'dashboard', date: '2026-09-30' }),
    base + '?view=dashboard&date=2026-09-30'
  );
  const { call } = harness();
  const user = call('bootstrap', {}, 'staff-one@example.org');
  assert.equal(user.actor.email, 'staff-one@example.org');
  assert.ok(user.people.every((p) => !p.email));
  assert.throws(
    () => call('dashboard', { expectedActor: 'staff-one' }, 'staff-two@example.org'),
    /account changed/
  );
});
test('carry-forward dates are read only from dated notes before the financial year', () => {
  const anchor = '2026-04-01';
  assert.equal(lib.carryDate_(46060, anchor), '2026-02-07');
  assert.equal(lib.carryDate_('26th Feb', anchor), '2026-02-26');
  assert.equal(lib.carryDate_('16th march', anchor), '2026-03-16');
  assert.equal(lib.carryDate_('14-Mar-2026\tSaturday', anchor), '2026-03-14');
  assert.equal(lib.carryDate_('14-Mar-2026 Monday', anchor), '');
  assert.equal(lib.carryDate_('31st Feb', anchor), '');
  assert.equal(lib.carryDate_('Met on 14 March', anchor), '');
  assert.equal(lib.carryDate_('', anchor), '');
  assert.equal(lib.carryDate_('26th Feb 2023', anchor), '');
  assert.equal(lib.legacyLeave_('Sick Leave - Half day'), 'care:1');
  const rows = [
    ['Date'],
    ['2025-10-02', '', '09:00', '17:00', '', 'Workshop', '', '#REF!'],
    ['2025-10-03', '', '00:00', '23:59', '', 'Residential', '', '#REF!']
  ];
  const original = rows.map((_, i) =>
    Array.from({ length: 8 }, (_, j) =>
      j === 7
        ? { error: { type: 'REF' }, formula: '=IF(TEXT(E' + (i + 1) + ', "HH:mm")="23:59", 0.5, "")' }
        : null
    )
  );
  const parsed = lib.legacyGrid_(rows, 'sample', 'test', original, 2025);
  assert.equal(parsed.issues.length, 0);
  assert.equal(parsed.days['2025-10-02'].earned, 0);
  assert.equal(parsed.days['2025-10-03'].earned, 1);
  assert.equal(parsed.days['2025-10-02'].sources[0].recalculatedFromTimes, true);
  original[1][7].formula = '=UNKNOWN()';
  assert.equal(lib.legacyGrid_(rows, 'sample', 'test', original, 2025).issues.length, 1);
});
test('annual history reconciles carry rows and status cells while preserving roster access and corrections', () => {
  const { db, call, props } = platform();
  const id = 'staff-one',
    date = '2026-03-07',
    retain = '2026-03-14',
    corrected = '2026-03-16';
  const existing = (d, version, earn, activities) =>
    db.commit([
      lib.put_(
        'entries/' + id + '~' + d,
        {
          employee: id,
          date: d,
          version,
          earn,
          fields: lib.normalDay_({ activities }),
          sources: [{ file: 'later', row: 3 }]
        },
        null
      )
    ]);
  existing(date, 1, 2, 'Carry evidence');
  existing(retain, 1, 2, 'Retained');
  existing(corrected, 2, 0, 'HR correction');
  const before = db.get('entries/' + id + '~' + retain);
  const head = [
    'Date',
    'Day',
    'In',
    'Out',
    'Hours',
    'Activity',
    'Leave',
    'Earned',
    'Comp Off Status/Consumed (I)'
  ];
  const rows = [
    head,
    ['2025-03-31', '', '', '', '', 'Outside year'],
    [date, '', 0, 0.5, '', 'Workshop', '', 0.5, 'Expired'],
    ['2026-03-09', '', '', '', '', '', 'Comp Off'],
    [corrected, '', '', '', '', 'Older description', 'Sick Leave']
  ];
  const sheet = (title, rows) => ({
    properties: { title, sheetId: 1 },
    data: [
      {
        rowData: rows.map((r) => ({
          values: r.map((v) => ({
            effectiveValue: typeof v === 'number' ? { numberValue: v } : { stringValue: v }
          }))
        }))
      }
    ]
  });
  const source = {
    properties: { title: 'Historical test', timeZone: 'Asia/Kolkata' },
    sheets: [
      sheet('Employees', [
        ['Name'],
        ['Workshop', 'Inactive', 'staff-one@example.org', '', '', '', '', '', '', '2024-01-01'],
        ['Former', 'Active', 'former@example.org', '', '', '', '', '', '', '2024-01-01']
      ]),
      sheet('Dashboard', []),
      sheet('Holidays List', [
        ['Date', 'Name'],
        ['2025-10-01', 'Earlier holiday'],
        ['2026-06-01', 'Outside year']
      ]),
      sheet('Workshop', rows),
      sheet('Former', [head, ['2025-07-01', '', '', '', '', 'Visit']])
    ]
  };
  lib.ScriptApp = { getOAuthToken: () => 'synthetic' };
  lib.UrlFetchApp = {
    fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(source) })
  };
  const notices = db.prefix('mail', '').length;
  const sourceId = 'synthetic-history-file-identifier';
  const counts = lib.stageHistoricalFinancialYear(sourceId, 2025);
  assert.deepEqual(
    { ...counts },
    {
      people: 2,
      entries: 4,
      newEntries: 2,
      overlaps: 2,
      retained: 1,
      historicalProfiles: 1,
      recalculatedEarnings: 0
    }
  );
  const staged = props.get('HISTORY_STAGED_FILE_ID');
  lib.importHistoricalFinancialYear();
  lib.stageHistoricalFinancialYear(sourceId, 2025);
  lib.importHistoricalFinancialYear();
  assert.equal(staged, props.get('HISTORY_STAGED_FILE_ID'));
  assert.equal(lib.verifyHistoricalFinancialYear().entries, 4);
  const saved = db.get('entries/' + id + '~' + date).value;
  assert.equal(saved.fields.activities, 'Workshop\nCarry evidence');
  assert.equal(saved.fields.checkIn, '00:00');
  assert.equal(saved.earn, 2);
  assert.equal(saved.sources.length, 2);
  assert.equal(db.get('entries/' + id + '~' + retain).token, before.token);
  assert.equal(db.get('entries/' + id + '~' + corrected).value.fields.activities, 'HR correction');
  const people = db.get('config/roster').value.people;
  assert.equal(people.find((p) => p.id === id).active, true);
  assert.equal(people.find((p) => p.email === 'former@example.org').active, false);
  assert.equal(db.get('books/' + id + '~2025').value.events['2026-03-09'].leave, 'comp:2');
  assert.equal(db.get('entries/' + id + '~2025-03-31'), null);
  assert.equal(db.get('config/policy').value.holidays['2026-06-01'], undefined);
  assert.equal(db.prefix('mail', '').length, notices);
  assert.ok(call('bootstrap', {}, 'staff-one@example.org').years.includes(2025));
});
test('the complete source snapshot, undated credits, hidden tabs and working entries survive an idempotent transfer', () => {
  const { ctx, db, call, props } = platform();
  function cell(v) {
    if (v === null) return {};
    if (typeof v === 'object') return v;
    const type =
      typeof v === 'number' ? 'numberValue' : typeof v === 'boolean' ? 'boolValue' : 'stringValue';
    return { effectiveValue: { [type]: v }, userEnteredValue: { [type]: v }, formattedValue: String(v) };
  }
  const sheet = (title, sheetId, rows, hidden = false) => ({
    properties: { title, sheetId, hidden },
    data: [{ rowData: rows.map((r) => ({ values: r.map(cell) })) }]
  });
  const zero = {
    effectiveValue: { numberValue: 0 },
    formattedValue: '0.00',
    userEnteredValue: { formulaValue: '=1-1' },
    note: 'Original note'
  };
  const source = {
    properties: { title: 'History workbook', timeZone: 'Asia/Kolkata' },
    sheets: [
      sheet('Employees', 1, [
        ['Name'],
        ['Sample', 'Active', 'history@example.org', 'Coordinator', '', '', '', '', '', '2024-01-01']
      ]),
      sheet('Holidays List', 2, [
        ['Date', 'Name'],
        ['2026-04-01', 'Holiday']
      ]),
      sheet('Dashboard', 3, [
        ['Employee', 'Earned'],
        ['Sample', zero, false]
      ]),
      sheet('Sample', 4, [
        ['Date'],
        ['', '', 0.375, 0.625, '', '', '', 1, '', '14-Mar-2026 Saturday'],
        ['', '', 0.375, 0.625, '', '', '', 1],
        ['2026-04-01', '', '', '', '', 'Work recorded', 'Sick Leave - Half day']
      ]),
      sheet('Extra source tab', 5, [['Text', false, 0, 'extra value']], true)
    ]
  };
  lib.ScriptApp = { getOAuthToken: () => 'workspace-test' };
  lib.UrlFetchApp = {
    fetch: () => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(source) })
  };
  props.set('LEGACY_SHEET_IDS', 'source-id');
  const notices = db.prefix('mail', '').length;
  lib.reviewTimesheetHistory();
  lib.transferTimesheetHistory();
  lib.transferTimesheetHistory();
  lib.verifyTimesheetTransfer();
  const [state] = db.prefix('imports', '');
  assert.equal(state.value.verification.entries, 2);
  assert.equal(state.value.verification.issues, 1);
  assert.equal(state.value.verification.assignedCarryDates, 0);
  assert.equal(state.value.verification.tabs, 5);
  assert.equal(db.prefix('mail', '').length, notices);
  const [archive] = call('sourceWorkbooks');
  assert.equal(archive.issues[0].earned, 1);
  assert.equal(archive.issues[0].row, 3);
  assert.equal(archive.tabs.at(-1).hidden, true);
  const page = call('sourcePage', { batch: archive.batch, tab: 2, page: 0 });
  assert.equal(page.rows[1][1].d, '0.00');
  assert.equal(page.rows[1][1].formula, '=1-1');
  assert.equal(page.rows[1][1].note, 'Original note');
  assert.equal(page.rows[1][2].v, false);
  assert.throws(
    () => call('sourcePage', { batch: archive.batch, tab: 0, page: 0 }, 'staff-one@example.org'),
    /HR access/
  );
  assert.throws(() => call('sourceWorkbooks', {}, 'staff-one@example.org'), /HR access/);
  assert.equal(
    db.prefix('entries', '').find((r) => r.value.date === '2026-04-01').value.fields.leave,
    'care:1'
  );
  const mark = state.value.verification;
  assert.equal(mark.cells, archive.cells);
  assert.equal(ctx.db.get('config/policy').value.holidays['2026-04-01'], 'Holiday');
});
test('a reviewed historical import crosses April, is repeatable, and sends no onboarding or shortfall mail', () => {
  const { ctx, db, call, props, dirs } = platform(),
    folder = dirs.get(ctx.backupFolder),
    mailCount = db.prefix('mail', '').length;
  const fields = { checkIn: '', checkOut: '', activities: 'Fieldwork', reflection: '', leave: '' };
  const review = {
    schema: 1,
    approved: false,
    holidays: {},
    people: [
      {
        name: 'Archive Example',
        email: 'archive@example.org',
        joined: '2025-01-01',
        active: true,
        days: {
          '2026-03-28': {
            earned: 1,
            fields: { ...fields, checkIn: '09:00', checkOut: '12:30' },
            sources: [
              { file: 'prior', row: 11, assignedCarryDate: '2026-03-28', originalDateBlank: true },
              { file: 'current', row: 2 }
            ]
          },
          '2026-04-02': {
            earned: 0,
            fields: { ...fields, leave: 'comp:2' },
            sources: [{ file: 'current', row: 7 }]
          }
        }
      }
    ]
  };
  props.set(
    'LEGACY_REVIEW_FILE_ID',
    folder.createFile('unreviewed.json', JSON.stringify(review)).getId()
  );
  assert.throws(() => lib.importReviewedTimesheetHistory(), /HR must confirm/);
  review.approved = true;
  props.set('LEGACY_REVIEW_FILE_ID', folder.createFile('reviewed.json', JSON.stringify(review)).getId());
  lib.importReviewedTimesheetHistory();
  lib.importReviewedTimesheetHistory();
  const person = call('admin').people.find((p) => p.email === 'archive@example.org');
  assert.equal(db.prefix('entries', person.id + '~').length, 2);
  assert.equal(db.prefix('mail', '').length, mailCount);
  assert.equal(call('ledger', { employee: person.id, date: '2026-04-02' }).comp, -0.5);
  const march = call('month', { employee: person.id, month: '2026-03' });
  assert.equal(march.entries[0].assignedCarryDate, true);
  const month = call('month', { employee: person.id, month: '2026-04' });
  assert.equal(month.entries[0].assignedCarryDate, false);
  assert.equal(month.entries[0].reconstructed, true);
  call('finance', {
    employee: person.id,
    date: '2026-04-02',
    kind: 'usePlan',
    plan: [{ id: '2026-03-28', units: 1 }],
    request: 'verify-original',
    reason: 'Checked original dated register'
  });
  assert.equal(call('month', { employee: person.id, month: '2026-04' }).entries[0].reconstructed, false);
});
test('nightly snapshot and isolated restore compare every document and suppress outgoing messages', () => {
  const { db, ctx, props, testDb, dirs, deliveries } = platform();
  const snapshotBefore = db.docs.size;
  lib.backUpTimesheet();
  const mark = db.get('ops/backup').value,
    dir = dirs.get(mark.folder);
  assert.ok(dir.getFilesByName('manifest.json').hasNext());
  assert.equal(mark.count, snapshotBefore);
  props.set('RESTORE_PROJECT_ID', ctx.project);
  assert.throws(() => lib.verifyTimesheetRestore(), /separate/);
  props.set('RESTORE_PROJECT_ID', 'rubaroo-test');
  lib.verifyTimesheetRestore();
  assert.equal(testDb.get('ops/restoreFence').value.mailDisabled, true);
  for (const [id, row] of db.docs)
    if (!id.startsWith('ops/')) assert.deepEqual(testDb.get(id).value, row.value);
  lib.runtime_ = () => ({ ...ctx, db: testDb });
  lib.dispatchNotices_();
  assert.equal(deliveries.length, 0);
});
test('HR verifies an uploaded backup, resumes it, then switches live data atomically with current access', () => {
  const { db, ctx, call, props, dirs } = platform();
  const hr = 'hr-team@example.org',
    staff = 'staff-two@example.org';
  const patch = { activities: 'Before backup' };
  call(
    'saveDay',
    {
      employee: 'staff-one',
      date: '2026-12-01',
      request: randomUUID(),
      patch,
      base: { activities: '' }
    },
    'staff-one@example.org'
  );
  lib.backUpTimesheet();
  const list = call('backups', {}, hr);
  assert.equal(list.items.length, 1);
  assert.throws(() => call('backups', {}, staff), /HR/);
  const folder = list.items[0].id,
    manifest = call('backupFiles', { folder }, hr);
  const parts = call('backupFiles', { folder, offset: 0 }, hr).map((p) => p.bytes);
  assert.throws(() => call('backupFiles', { folder: ctx.backupFolder }, hr), /backup folder/);
  const fake = structuredClone(manifest);
  fake.parts[1].sha = '0'.repeat(64);
  assert.throws(() => call('restoreBegin', { manifest: fake }, hr), /verified/);
  const job = call('restoreBegin', { manifest }, hr);
  const testDb = lib.firestore_(ctx.project, job.id, true);
  assert.throws(() => call('restoreFinish', { id: job.id, confirm: true }, hr), /every part/);
  call('restoreUpload', { id: job.id, offset: 0, files: [parts[0]] }, hr);
  const damaged = Buffer.from(gzipSync(Buffer.from('[]'))).toString('base64');
  assert.throws(
    () => call('restoreUpload', { id: job.id, offset: 1, files: [damaged] }, hr),
    /checksum/
  );
  assert.equal(call('restoreBegin', { manifest }, hr).next, 1);
  assert.equal(props.get('ACTIVE_GENERATION'), undefined);
  const done = call('restoreUpload', { id: job.id, offset: 0, files: parts }, hr);
  assert.equal(done.state, 'ready');
  assert.equal(done.verified, manifest.count);
  const live = db.get('config/roster');
  live.value.people.find((p) => p.id === 'staff-one').active = false;
  db.commit([live]);
  assert.throws(() => call('restoreFinish', { id: job.id, confirm: true }, staff), /HR/);
  assert.equal(call('restoreFinish', { id: job.id, confirm: true }, hr).generation, job.id);
  assert.equal(props.get('ACTIVE_GENERATION'), job.id);
  assert.equal(testDb.get('config/roster').value.people.find((p) => p.id === 'staff-one').active, false);
  assert.equal(testDb.get('entries/staff-one~2026-12-01').value.fields.activities, 'Before backup');
  assert.ok(testDb.get('audit/restore-' + job.id));
  assert.equal(
    lib.restoreInfo_(db.get('system/restore'), { ...ctx, generation: job.id }).state,
    'complete'
  );
  assert.ok(dirs.get(folder));
});
test('provider acknowledgement is recorded once and ambiguous send failures require explicit review', () => {
  const { db, ctx, call, deliveries } = platform();
  lib.dispatchNotices_();
  assert.equal(deliveries.length, 3);
  lib.dispatchNotices_();
  assert.equal(deliveries.length, 3);
  lib.buildSummaries_(ctx, '2026-12-01');
  lib.MailApp.sendEmail = () => {
    throw Error('Provider interrupted');
  };
  lib.dispatchNotices_();
  const uncertain = db.where('mail', 'state', 'uncertain');
  assert.equal(uncertain.length, 3);
  const id = uncertain[0].path.slice(5);
  assert.throws(() => call('retryMail', { id }), /Check sent mail/);
  call('retryMail', { id, checked: true });
  lib.MailApp.sendEmail = (m) => deliveries.push(m);
  lib.dispatchNotices_();
  assert.equal(db.get('mail/' + id).value.state, 'sent');
  assert.equal(deliveries.length, 4);
});
