import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, lib } from '../tools/harness.mjs';

function fixture() {
  const h = harness(),
    emp = 'staff-one',
    mail = emp + '@example.org';
  const save = (d, patch, settings = {}) => {
    const old = h.db.get('entries/' + emp + '~' + d)?.value.fields || {};
    return h.call(
      'saveDay',
      {
        employee: emp,
        date: d,
        request: h.uid(),
        base: Object.fromEntries(Object.keys(patch).map((k) => [k, old[k] || ''])),
        patch,
        ...settings
      },
      mail
    );
  };
  const ledger = (d) => h.call('ledger', { employee: emp, date: d }, mail);
  return { ...h, emp, mail, save, ledger };
}
test('a retried full-to-half correction returns the original credit and the dashboard shows 1.5 days', () => {
  const h = fixture();
  h.save('2026-03-21', { checkIn: '08:00', checkOut: '12:00' });
  h.save('2026-03-28', { checkIn: '08:00', checkOut: '12:00' });
  h.save('2026-04-02', { leave: 'comp:2' });
  const request = h.uid(),
    settings = { request, base: { leave: 'comp:2' } };
  const first = h.save('2026-04-02', { leave: 'comp:1' }, settings),
    again = h.save('2026-04-02', { leave: 'comp:1' }, settings);
  assert.equal(first.traces['2026-04-02'].used, 1);
  assert.equal(again.traces['2026-04-02'].allocations[0].id, '2026-03-21');
  const row = h
    .call('dashboard', { date: '2026-04-02' }, 'staff-two@example.org')
    .find((r) => r.person.id === h.emp);
  assert.equal(row.comp, 1.5);
  assert.equal(row.detail.comp.used, 0.5);
  assert.equal(row.detail.comp.earned, 0);
  assert.equal(h.db.get('audit/' + request).value.ledgerChanges[0].before.used, 2);
});
test('HR can verify original earnings and the audit records the effect on a later booking', () => {
  const h = fixture();
  h.save('2026-04-04', { checkIn: '09:00', checkOut: '12:30' });
  h.save('2026-04-06', { leave: 'comp:2' });
  const req = {
    employee: h.emp,
    date: '2026-04-04',
    request: h.uid(),
    kind: 'earning',
    units: 2,
    reason: 'Attendance register confirms a full workshop.'
  };
  assert.throws(() => h.call('finance', req, h.mail), /HR access/);
  h.call('finance', req);
  h.call('finance', req);
  assert.equal(h.ledger('2026-04-06').comp, 0);
  const audit = h.db.get('audit/' + req.request).value;
  assert.equal(audit.ledgerChanges.find((c) => c.id === '2026-04-06').after.shortfall, 0);
  h.save('2026-04-04', { checkOut: '12:45' });
  assert.equal(
    h
      .call('month', { employee: h.emp, month: '2026-04' }, h.mail)
      .entries.find((e) => e.date === '2026-04-04').earn,
    2
  );
});

test('earn oldest first, cross the financial year, reverse a booking once', () => {
  const h = fixture();
  h.save('2026-03-07', { checkIn: '09:00', checkOut: '12:30' });
  h.save('2026-03-14', { checkIn: '09:00', checkOut: '12:30' });
  h.save('2026-04-01', { leave: 'comp:2' });
  assert.deepEqual(
    Array.from(h.ledger('2026-04-01').traces['2026-04-01'].allocations, (x) => x.id),
    ['2026-03-07', '2026-03-14']
  );
  const req = { request: h.uid(), base: { leave: 'comp:2' } };
  h.save('2026-04-01', { leave: 'comp:1' }, req);
  h.save('2026-04-01', { leave: 'comp:1' }, req);
  assert.equal(h.ledger('2026-04-01').comp, 0.5);
  assert.equal(h.ledger('2026-05-14').comp, 0);
  assert.equal(h.call('years', { employee: h.emp }, h.mail).length, 2);
});
test('shortfall email is unique, settlement has the earning date and HR can correct it', () => {
  const h = fixture();
  h.save('2026-04-04', { checkIn: '09:00', checkOut: '12:30' });
  const req = { request: h.uid(), base: { leave: '' } };
  h.save('2026-04-06', { leave: 'comp:2' }, req);
  h.save('2026-04-06', { leave: 'comp:2' }, req);
  h.save('2026-04-06', { activities: 'Updated notes' });
  const mail = h.db.where('mail', 'kind', 'shortfall');
  assert.equal(mail.length, 1);
  assert.equal(mail[0].value.before, 0.5);
  assert.equal(mail[0].value.after, -0.5);
  assert.equal(mail[0].value.recipients.length, 2);
  h.save('2026-04-11', { checkIn: '08:00', checkOut: '12:00' });
  assert.equal(h.ledger('2026-04-10').comp, -0.5);
  assert.equal(h.ledger('2026-04-11').comp, 0.5);
  assert.equal(h.ledger('2026-04-11').traces['2026-04-11'].settlements[0].id, '2026-04-06');
  h.call('finance', {
    employee: h.emp,
    date: '2026-04-11',
    request: h.uid(),
    kind: 'settlePlan',
    plan: [],
    reason: 'Reviewed opening credit.'
  });
  assert.equal(h.ledger('2026-04-11').outstanding.length, 1);
  assert.equal(h.ledger('2026-04-11').available[0].left, 2);
});
test('eligibility is evaluated on the leave date through day 60', () => {
  const h = fixture();
  h.save('2026-03-07', { checkIn: '08:00', checkOut: '12:00' });
  assert.equal(h.ledger('2026-05-06').comp, 1);
  assert.equal(h.ledger('2026-05-07').comp, 0);
  h.save('2026-05-07', { leave: 'comp:2' });
  assert.equal(h.ledger('2026-05-07').comp, -1);
});
test('different fields merge, same-field stale writes return the current entry, unrelated days save', () => {
  const h = fixture();
  h.save('2026-04-01', { activities: 'Original' });
  h.save('2026-04-01', { reflection: 'Field visit' }, { base: { reflection: '' } });
  const conflict = h.save('2026-04-01', { activities: 'Changed' }, { base: { activities: '' } });
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.entry.fields.activities, 'Original');
  h.save('2026-04-02', { activities: 'Next day' });
  assert.equal(h.call('month', { employee: h.emp, month: '2026-04' }, h.mail).entries.length, 2);
});
test('colleagues read, HR corrects with a reason, offboarding ends access and hides archives', () => {
  const h = fixture();
  h.save('2026-04-02', { reflection: 'Sunny' });
  const peer = 'staff-two@example.org';
  assert.equal(
    h.call('month', { employee: h.emp, month: '2026-04' }, peer).entries[0].fields.reflection,
    'Sunny'
  );
  const change = {
    employee: h.emp,
    date: '2026-04-02',
    base: { reflection: 'Sunny' },
    patch: { reflection: 'Cloudy' },
    request: h.uid()
  };
  assert.throws(() => h.call('saveDay', change, peer), /HR access/);
  assert.throws(() => h.call('saveDay', change), /reason/);
  h.call('saveDay', { ...change, reason: 'Staff requested correction' });
  const p = h.call('admin').people.find((p) => p.id === h.emp);
  h.call('person', { request: h.uid(), base: p.revision, person: { ...p, active: false } });
  assert.throws(() => h.call('bootstrap', {}, h.mail), /active Rubaroo/);
  assert.throws(() => h.call('month', { employee: h.emp, month: '2026-04' }, peer), /unavailable/);
  assert.equal(h.call('month', { employee: h.emp, month: '2026-04' }).entries.length, 1);
  assert.throws(() => h.call('admin', {}, peer), /HR access/);
});
test('dated HR policies preserve earlier earnings and staff cannot promote themselves', () => {
  const h = fixture(),
    policy = h.call('admin').settings;
  h.save('2026-12-05', { activities: 'Upcoming session' });
  h.save('2026-11-28', { checkIn: '09:00', checkOut: '13:00' });
  h.call('policy', {
    base: 0,
    request: h.uid(),
    reason: 'New threshold',
    version: { ...policy.versions[0], from: '2026-12-04', fullMinutes: 300 }
  });
  h.save('2026-12-05', { checkIn: '09:00', checkOut: '13:00' });
  assert.equal(h.ledger('2026-12-05').traces['2026-11-28'].earned, 2);
  assert.equal(h.ledger('2026-12-05').traces['2026-12-05'].earned, 1);
  assert.throws(() => h.call('policy', { request: h.uid(), reason: 'Change' }, h.mail), /HR access/);
  const p = h.call('admin').people.find((p) => p.id === h.emp);
  assert.throws(
    () =>
      h.call(
        'person',
        { base: p.revision, request: h.uid(), person: { ...p, role: 'owner' } },
        'hr-team@example.org'
      ),
    /owner/
  );
});
test('the shared Workspace owner can manage staff without accruing employee leave', () => {
  const h = fixture();
  assert.equal(h.call('bootstrap').actor.hasTimesheet, false);
  assert.equal(
    h.call('dashboard', { date: '2026-12-04' }).some((row) => row.person.id === 'owner'),
    false
  );
  assert.throws(() => h.call('month', { employee: 'owner', month: '2026-12' }, h.mail), /unavailable/);
  lib.buildSummaries_(h.ctx, '2026-12-04');
  assert.equal(h.db.get('mail/monthly~2026-12~owner'), null);
});
test('simultaneous March earnings and April leave retry as one consistent ledger', () => {
  const h = fixture(),
    commit = h.db.commit.bind(h.db),
    request = h.uid();
  let racing = true;
  h.db.commit = (writes) => {
    if (racing && writes.some((w) => w.path === 'entries/staff-one~2026-04-01')) {
      racing = false;
      h.save('2026-03-28', { checkIn: '08:00', checkOut: '12:00' });
    }
    commit(writes);
  };
  const book = () => h.save('2026-04-01', { leave: 'comp:2' }, { request, base: { leave: '' } });
  assert.throws(book, (e) => e.code === 'busy');
  assert.equal(h.db.get('audit/' + request), null);
  book();
  book();
  assert.equal(h.ledger('2026-04-01').comp, 0);
  assert.equal(h.db.where('mail', 'kind', 'shortfall').length, 0);
});
test('care accrues on joining, casual follows probation, monthly notices run once', () => {
  const h = fixture(),
    p = { joined: '2026-04-15' },
    s = lib.initialPolicy_();
  assert.equal(lib.entitlements_(p, s, '2026-07-01').care, 4);
  assert.equal(lib.entitlements_(p, s, '2026-07-01').casual, 0);
  assert.equal(lib.entitlements_(p, s, '2026-08-01').casual, 1);
  lib.buildSummaries_(h.ctx, '2026-12-01');
  lib.buildSummaries_(h.ctx, '2026-12-01');
  assert.equal(h.db.where('mail', 'kind', 'monthly').length, 3);
});
test('migration keeps undated credits for verification and counts an identical source day once', () => {
  const h = fixture(),
    serial = (d) => Math.round((Date.parse(d + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
  const day = [serial('2026-03-07'), 'Saturday', 0.375, 0.55, '', 'Workshop', '', 1, 0, ''];
  const sample = lib.legacyGrid_(
    [[], day, day, ['', '', 0.375, 0.55, '', '', '', 1, 0, 'March note']],
    'example',
    'Person'
  );
  assert.equal(Object.keys(sample.days).length, 1);
  assert.equal(sample.days['2026-03-07'].sources.length, 2);
  assert.equal(sample.issues.length, 1);
  assert.equal(sample.issues[0].raw[9], 'March note');
  assert.equal(lib.minutes_({ checkIn: '17:00', checkOut: '08:00' }), null);
  const native = { text: 'x', amount: 0.5, rows: [{ active: false, empty: null }] };
  assert.deepEqual(JSON.parse(JSON.stringify(lib.unwire_(lib.wire_(native)))), native);
});
