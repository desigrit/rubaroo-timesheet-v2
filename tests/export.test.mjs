import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import * as zip from 'fflate';
import { harness, lib } from '../tools/harness.mjs';
import { platform } from '../tools/mock-platform.mjs';

test('a peer downloads only the selected employee and fiscal year with Excel data types', () => {
  const { ctx, db, call, uid } = harness();
  const note = '=1+1\nकार्य & <programme>';
  const save = (employee, date, patch) =>
    call(
      'saveDay',
      {
        employee,
        date,
        request: uid(),
        patch,
        base: Object.fromEntries(Object.keys(patch).map((k) => [k, '']))
      },
      employee + '@example.org'
    );
  save('staff-one', '2026-04-04', { checkIn: '09:00', checkOut: '14:30', activities: note });
  save('staff-one', '2027-03-31', { leave: 'comp:1', reflection: 'Last day' });
  save('staff-one', '2026-03-31', { activities: 'outside year' });
  save('staff-two', '2026-04-04', { activities: 'different employee' });
  const args = { employee: 'staff-one', year: 2026 };
  const data = call('exportTimesheet', args, 'staff-two@example.org');
  assert.deepEqual(Object.keys(data.rows).sort(), ['2026-04-04', '2027-03-31']);
  assert.equal(data.rows['2026-04-04'].earned, 1);
  assert.equal(data.rows['2027-03-31'].used, 0.5);
  assert.match(data.rows['2027-03-31'].leave, /half day/);
  const book = vm.runInNewContext(
    readFileSync('src/ExportRows.js', 'utf8') +
      '\n' +
      readFileSync('src/Workbook.js', 'utf8') +
      '\ntimesheetWorkbook_'
  );
  const xml = zip.strFromU8(zip.unzipSync(book(data, zip))['xl/worksheets/sheet1.xml']);
  assert.equal((xml.match(/<row /g) || []).length, 369);
  assert.match(xml, /<c r="C7" s="4"><v>0.375<\/v><\/c>/);
  assert.match(xml, /t="inlineStr"><is><t xml:space="preserve">=1\+1\nकार्य &amp; &lt;programme&gt;/);
  assert.doesNotMatch(xml, /different employee|outside year/);
  assert.match(xml, /SUM\(E4:E368\)/);
  assert.throws(() => call('exportTimesheet', args, 'unknown@example.org'), /active/);
  const roster = db.get('config/roster');
  roster.value.people.find((p) => p.id === 'staff-one').active = false;
  db.commit([roster]);
  assert.throws(() => call('exportTimesheet', args, 'staff-two@example.org'), /unavailable/);
  assert.equal(call('exportTimesheet', args, ctx.owner).year, 2026);
});

test('native sheets preserve literal text, leap day, numeric time and the authorised employee and FY', () => {
  const { call, ctx, sheetFiles, db } = platform();
  const author = 'staff-one@example.org',
    viewer = 'staff-two@example.org';
  for (const [employee, date, activities] of [
    ['staff-one', '2024-02-29', '=1+1\nसाथी'],
    ['staff-two', '2024-02-29', 'Other colleague'],
    ['staff-one', '2024-04-01', 'Next financial year']
  ]) {
    const patch = { checkIn: '00:00', checkOut: '07:30', activities };
    call(
      'saveDay',
      {
        employee,
        date,
        request: crypto.randomUUID(),
        patch,
        base: { checkIn: '', checkOut: '', activities: '' }
      },
      employee + '@example.org'
    );
  }
  const args = {
    format: 'sheets',
    employee: 'staff-one',
    year: 2023,
    request: 'export-one',
    email: author
  };
  assert.throws(() => call('exportTimesheet', args, 'unlisted@example.org'), /active/);
  assert.throws(() => call('exportTimesheet', { ...args, request: '' }, viewer), /identifier/);
  const { url } = call('exportTimesheet', args, viewer);
  const [file] = sheetFiles.values();
  assert.match(
    url,
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/sheet-[\w-]+\/edit\?authuser=staff-two%40example\.org$/
  );
  assert.deepEqual([...file.writers], [viewer]);
  assert.match(file.title, /Workshop Coordinator.*2023-24/);
  const reqs = file.requests,
    rows = reqs.find((r) => r.updateCells).updateCells.rows;
  assert.equal(rows.length, 368);
  assert.deepEqual(
    Array.from(rows[0].values, (v) => v.userEnteredValue.stringValue),
    [
      'Date',
      'Day',
      'Check-in',
      'Check-out',
      'Total hours',
      'Activity description',
      'Leave',
      'Comp-off earned (days)',
      'Comp-off used (days)',
      'Reflections',
      'Holiday'
    ]
  );
  const leap = rows.find(
    (r) => r.values[0].userEnteredValue?.numberValue === Date.UTC(2024, 1, 29) / 86400000 + 25569
  );
  assert.equal(leap.values[2].userEnteredValue.numberValue, 0);
  assert.equal(leap.values[3].userEnteredValue.numberValue, 7.5 / 24);
  assert.equal(leap.values[4].userEnteredValue.numberValue, 7.5 / 24);
  assert.equal(leap.values[5].userEnteredValue.stringValue, '=1+1\nसाथी');
  assert.equal(rows.at(-1).values[4].userEnteredValue.formulaValue, '=SUM(E2:E367)');
  assert.doesNotMatch(JSON.stringify(rows), /Other colleague|Next financial year/);
  assert.equal(reqs[0].updateSpreadsheetProperties.properties.timeZone, 'Asia/Kolkata');
  assert.equal(reqs[0].updateSpreadsheetProperties.properties.locale, 'en_GB');
  assert.equal(reqs[1].updateSheetProperties.properties.gridProperties.frozenRowCount, 1);
  assert.match(JSON.stringify(reqs), /h:mm AM\/PM/);
  assert.equal(call('exportTimesheet', args, viewer).url, url);
  assert.notEqual(call('exportTimesheet', { ...args, request: 'new-export' }, viewer).url, url);
  assert.notEqual(call('exportTimesheet', args, ctx.owner).url, url);
  const roster = db.get('config/roster');
  roster.value.people.find((p) => p.id === 'staff-one').active = false;
  db.commit([roster]);
  assert.throws(() => call('exportTimesheet', args, viewer), /unavailable/);
  assert.equal(sheetFiles.size, 3);
});

test('interrupted writing and sharing resume on the private original without overwriting a finished copy', () => {
  const { call, ctx, sheetFiles } = platform();
  const drive = ctx.sheetExport,
    fill = drive.fill,
    share = drive.share;
  let fills = 0,
    shares = 0;
  drive.fill = (...args) => {
    if (++fills === 1) throw Error('interrupted write');
    return fill(...args);
  };
  drive.share = (...args) => {
    if (++shares === 1) throw Error('interrupted share');
    return share(...args);
  };
  const run = () =>
    call(
      'exportTimesheet',
      { format: 'sheets', employee: 'staff-one', year: 2026, request: 'retry-export' },
      'staff-two@example.org'
    );
  assert.throws(run, /interrupted write/);
  assert.throws(run, /interrupted share/);
  assert.equal(sheetFiles.size, 1);
  assert.equal([...sheetFiles.values()][0].writers.size, 0);
  assert.equal(run().url, run().url);
  assert.equal(fills, 2);
  assert.equal(sheetFiles.size, 1);
});

test('Drive creates a restricted native file and grants only the verified exporting account silent edit access', () => {
  const { call, ctx } = platform();
  delete ctx.sheetExport;
  const cache = new Map(),
    requests = [],
    permissions = [{ type: 'user', emailAddress: ctx.owner, role: 'owner' }];
  lib.LockService.getUserLock = () => ({ tryLock: () => true, releaseLock: () => {} });
  lib.CacheService = {
    getScriptCache: () => ({ get: (k) => cache.get(k), put: (k, v) => cache.set(k, v) })
  };
  lib.ScriptApp = { getOAuthToken: () => 'isolated-test' };
  lib.UrlFetchApp = {
    fetch(url, opts) {
      const u = new URL(url),
        method = opts.method,
        body = opts.payload ? JSON.parse(opts.payload) : null;
      requests.push({ u, method, body });
      let data;
      if (u.pathname.endsWith('/permissions')) {
        if (method === 'post') permissions.push(body);
        data = { permissions };
      } else if (u.pathname === '/drive/v3/files') {
        if (method === 'post') {
          assert.equal(u.searchParams.get('ignoreDefaultVisibility'), 'true');
          assert.equal(body.mimeType, 'application/vnd.google-apps.spreadsheet');
          assert.equal(body.parents, undefined);
        }
        data = method === 'get' ? { files: [] } : { id: 'native-id', appProperties: body.appProperties };
      } else if (u.pathname === '/v4/spreadsheets/native-id')
        data = { sheets: [{ properties: { sheetId: 92 } }] };
      else data = {};
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(data) };
    }
  };
  const viewer = 'staff-two@example.org',
    args = {
      format: 'sheets',
      employee: 'staff-one',
      year: 2026,
      request: 'one-click',
      email: 'someone-else@example.org'
    };
  const result = call('exportTimesheet', args, viewer);
  assert.equal(call('exportTimesheet', args, viewer).url, result.url);
  const shares = requests.filter((r) => r.u.pathname.endsWith('/permissions') && r.method === 'post');
  assert.equal(shares.length, 1);
  assert.equal(shares[0].u.searchParams.get('sendNotificationEmail'), 'false');
  assert.deepEqual(shares[0].body, { type: 'user', role: 'writer', emailAddress: viewer });
  assert.equal(requests.filter((r) => r.u.pathname.endsWith(':batchUpdate')).length, 1);
  assert.equal(
    requests.filter((r) => r.u.pathname === '/drive/v3/files' && r.method === 'post').length,
    1
  );
});
