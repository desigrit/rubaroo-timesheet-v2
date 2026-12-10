import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lib, harness } from '../tools/harness.mjs';
test('production REST adapter atomically persists records, rejects stale writes and reads a complete snapshot', () => {
  const project = 'rubaroo-ci';
  lib.ScriptApp = { getOAuthToken: () => 'owner' };
  lib.UrlFetchApp = {
    fetch: (url, op) => {
      const args = [
        '-sS',
        '-w',
        '\n%{http_code}',
        '-X',
        op.method.toUpperCase(),
        '-H',
        'Authorization: Bearer owner',
        '-H',
        'Content-Type: application/json'
      ];
      if (op.payload) args.push('--data-binary', op.payload);
      const out = execFileSync(
        'curl',
        [...args, url.replace('https://firestore.googleapis.com', 'http://127.0.0.1:8085')],
        { encoding: 'utf8' }
      );
      const end = out.lastIndexOf('\n');
      if (Number(out.slice(end + 1)) >= 400 && Number(out.slice(end + 1)) !== 404) {
        console.info('Emulator response:', op.method, url.split('/documents').at(-1), out.slice(0, end));
      }
      return {
        getResponseCode: () => Number(out.slice(end + 1)),
        getContentText: () => out.slice(0, end)
      };
    }
  };
  const h = harness(),
    db = lib.firestore_(project);
  lib.UrlFetchApp.fetchAll = (requests) =>
    requests.map(({ url, ...op }) => lib.UrlFetchApp.fetch(url, op));
  const ctx = { ...h.ctx, db },
    call = lib.appService_(ctx);
  lib.bootstrapStore_(ctx);
  call('person', {
    request: 'employee',
    person: { name: 'Test Employee', email: 'test@example.org', joined: '2025-04-01', role: 'staff' }
  });
  const save = (date, patch) =>
    call('saveDay', {
      employee: 'employee',
      date,
      patch,
      request: randomUUID(),
      base: Object.fromEntries(Object.keys(patch).map((k) => [k, ''])),
      reason: 'Checked with employee'
    });
  save('2026-04-04', { checkIn: '08:00', checkOut: '11:30' });
  save('2026-04-08', { leave: 'comp:2' });
  assert.equal(
    call('dashboard', { date: '2026-04-08' }).find((r) => r.person.id === 'employee').comp,
    -0.5
  );
  assert.equal(call('month', { employee: 'employee', month: '2026-04' }).entries.length, 2);
  const nextGroup = db.balanceBooks([
    ...Array.from({ length: 30 }, (_, i) => 'absent-' + i),
    'employee'
  ]);
  assert.equal(nextGroup.length, 1);
  assert.equal(nextGroup[0].value.employee, 'employee');
  assert.ok(nextGroup[0].value.events['2026-04-04']);
  assert.equal(db.where('mail', 'kind', 'shortfall', 10).length, 1);
  const paths = ['config/roster', 'config/policy', 'config/missing'];
  assert.equal(Object.keys(db.many(paths)).length, 2);
  const snapshot = db.snapshotTime(),
    page = db.page('entries', '', snapshot, 1);
  assert.equal(page.rows.length, 1);
  assert.ok(page.next);
  save('2026-04-10', { activities: 'Written after the backup began' });
  const rest = db.page('entries', page.next, snapshot, 1);
  assert.equal(rest.rows.length, 1);
  const tail = rest.next ? db.page('entries', rest.next, snapshot, 1).rows : [];
  assert.equal(tail.length, 0);
  assert.throws(() => db.commit([{ path: 'config/roster', token: null, value: { people: [] } }]));
  assert.equal(db.get('config/roster').value.people.length, 2);
  const gen = 'ad'.repeat(16),
    stage = lib.firestore_(project, gen, true),
    active = lib.firestore_(project, gen);
  const original = db.get('entries/employee~2026-04-04');
  stage.commit([
    {
      path: original.path,
      value: { ...original.value, fields: { ...original.value.fields, activities: 'From backup' } },
      token: null
    },
    { path: 'mail/sample', value: { state: 'pending' }, token: null }
  ]);
  assert.equal(active.get(original.path).value.fields.activities, 'From backup');
  assert.notEqual(db.get(original.path).value.fields.activities, 'From backup');
  assert.equal(active.get('mail/sample'), null);
  assert.equal(stage.get('mail/sample').value.state, 'pending');
  assert.equal(
    active.range('entries', 'employee~2026-04-01', 'employee~2027-03-31', ['date']).length,
    1
  );
  assert.equal(active.calendarMonth('employee', '2026-03', 2025, true, true).entries.length, 1);
  stage.remove([stage.get('mail/sample')]);
  assert.equal(stage.get('mail/sample'), null);
  for (const role of ['intern', 'volunteer', 'consultant']) {
    const email = role + '@example.org';
    call('person', {
      request: role,
      person: { name: role, email, joined: '2025-04-01', role }
    });
    const personal = lib.appService_({ ...ctx, email });
    const other = { employee: 'employee', month: '2026-04', date: '2026-04-04', calendar: true };
    assert.equal(personal('bootstrap', other).calendar.employee, role);
    const denied = (e) => e.code === 'forbidden';
    assert.throws(() => personal('month', other), denied);
    const day = personal('saveDay', {
      employee: role,
      date: other.date,
      patch: { checkIn: '09:00', checkOut: '18:00' },
      base: { checkIn: '', checkOut: '' },
      request: randomUUID()
    });
    if (role === 'intern') {
      assert.equal(day.entry.earn, 2);
      const rows = personal('dashboard', { date: other.date });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].person.id, role);
      assert.equal(rows[0].comp, 1);
    } else {
      assert.equal(day.entry.earn, 0);
      assert.equal(db.balanceBooks([role]).length, 0);
      assert.throws(() => personal('dashboard'), denied);
    }
  }
});
