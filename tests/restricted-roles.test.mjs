import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, lib } from '../tools/harness.mjs';
import { platform } from '../tools/mock-platform.mjs';

const roles = ['intern', 'volunteer', 'consultant'];
function addRole(h, role) {
  const email = role + '@example.org';
  h.call(
    'person',
    { request: role, person: { name: role, role, email, joined: '2025-01-01' } },
    'hr-team@example.org'
  );
  return (method, params = {}) => h.call(method, { employee: role, ...params }, email);
}
function enter(h, call, date, patch) {
  return call('saveDay', {
    date,
    patch,
    request: h.uid(),
    base: Object.fromEntries(Object.keys(patch).map((name) => [name, '']))
  });
}
const forbidden = (e) => e.code === 'forbidden';
test('restricted accounts keep the directory but can only open their own data across all routes', () => {
  const h = harness();
  const date = '2026-12-04';
  const peer = { employee: 'staff-one', month: '2026-12', window: true, date, year: 2026 };
  for (const role of roles) {
    const call = addRole(h, role);
    const packet = call('bootstrap', { ...peer, calendar: true });
    assert.equal(packet.calendar.employee, role);
    assert.ok(packet.people.some((p) => p.id === 'staff-one' && !p.canOpen));
    assert.equal(packet.people.filter((p) => p.canOpen).length, 1);
    assert.equal(packet.people.find((p) => p.canOpen).id, role);
    for (const method of [
      'month',
      'years',
      'ledger',
      'saveDay',
      'leaveCalendarEvent',
      'meetings',
      'admin',
      'history',
      'finance'
    ])
      assert.throws(() => call(method, peer), forbidden, method);
    for (const format of ['excel', 'pdf', 'sheets'])
      assert.throws(() => call('exportTimesheet', { ...peer, format }), forbidden);
    assert.equal(call('month', { month: peer.month }).editable, true);
    assert.equal(
      h.call('month', { employee: role, month: peer.month }, 'staff-two@example.org').editable,
      false
    );
    assert.throws(() => call('person', { person: { role: 'staff' } }), forbidden);
  }
  const people = h.call('admin').people;
  const promote = (id, role) => {
    const p = people.find((p) => p.id === id);
    h.call(
      'person',
      { base: p.revision, person: { ...p, role }, request: h.uid() },
      'hr-team@example.org'
    );
  };
  assert.throws(() => promote('intern', 'hr'), forbidden);
  assert.throws(() => promote('hr-team', 'consultant'), forbidden);
  assert.throws(() => promote('staff-one', 'owner'), forbidden);
  assert.throws(() => promote('staff-one', 'bogus'), forbidden);
});
test('interns keep probation leave beyond the normal probation period and see exactly one balance', () => {
  const h = harness('2026-12-09'),
    call = addRole(h, 'intern');
  const date = '2026-12-05';
  const result = enter(h, call, date, { checkIn: '09:00', checkOut: '16:00' });
  assert.equal(result.entry.earn, 2);
  enter(h, call, '2026-12-07', { leave: 'care:1' });
  enter(h, call, '2026-12-08', { leave: 'comp:1' });
  assert.throws(() => enter(h, call, '2027-05-07', { leave: 'casual:2' }), /internship/);
  const rows = call('dashboard', { employee: 'staff-one' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].person.id, 'intern');
  assert.equal(rows[0].casual, 0);
  assert.equal(rows[0].care, 8.5);
  assert.equal(rows[0].comp, 0.5);
  assert.equal(call('ledger').comp, 0.5);
  assert.ok(h.call('dashboard').some((p) => p.person.id === 'intern'));
  assert.throws(
    () =>
      h.call('finance', {
        employee: 'intern',
        date,
        kind: 'adjustment',
        bank: 'casual',
        units: 1,
        reason: 'check',
        request: h.uid()
      }),
    /internship/
  );
});
test('volunteers and consultants log time without leave, balances, calendar events or weekend credits', () => {
  const h = harness();
  for (const role of ['volunteer', 'consultant']) {
    const call = addRole(h, role),
      date = '2026-12-05';
    assert.equal(call('bootstrap').actor.dashboard, false);
    for (const method of ['dashboard', 'ledger', 'leaveCalendarEvent'])
      assert.throws(() => call(method, { date }), forbidden);
    for (const leave of ['casual:2', 'care:1', 'comp:2', 'other:1'])
      assert.throws(() => enter(h, call, date, { leave }), forbidden);
    const saved = enter(h, call, date, { checkIn: '09:00', checkOut: '18:30', activities: 'Training' });
    assert.equal(saved.entry.minutes, 570);
    assert.equal(saved.entry.earn, 0);
    assert.equal(h.db.prefix('books', role + '~').length, 0);
    const month = call('month', { month: '2026-12', window: true });
    assert.equal(month.entries[0].earn, 0);
    assert.equal(
      month.nearby.every(({ data }) => !data.leaveEligible),
      true
    );
    assert.equal(Object.keys(month.traces).length, 0);
    assert.equal(
      h.call('dashboard').some((row) => row.person.id === role),
      false
    );
    assert.throws(
      () =>
        h.call('finance', {
          employee: role,
          date,
          kind: 'earning',
          units: 2,
          reason: 'Weekend',
          request: h.uid()
        }),
      forbidden
    );
    const report = call('exportTimesheet', { year: 2026 });
    assert.equal(report.rows[date].activities, 'Training');
    assert.equal(lib.timesheetRows_(report).columns.length, 8);
    assert.equal(
      lib.nativeSheetRequests_(report, 0)[1].updateSheetProperties.properties.gridProperties.columnCount,
      8
    );
    assert.doesNotMatch(lib.exportPdf_(report), /leave|comp-off/i);
  }
});
test('a role change protects prior entries and suppresses pending and future leave summaries', () => {
  const h = platform('2026-12-01');
  const employee = 'staff-one',
    email = employee + '@example.org',
    date = '2026-11-28';
  h.call(
    'saveDay',
    {
      employee,
      date,
      request: 'weekend',
      base: { checkIn: '', checkOut: '' },
      patch: { checkIn: '09:00', checkOut: '17:00' }
    },
    email
  );
  h.call('sendEmail', {
    kind: 'monthly',
    request: 'prior-summary',
    audience: 'selected',
    ids: [employee]
  });
  const previous = h.call('admin').people.find((p) => p.id === employee);
  h.call('person', {
    person: { ...previous, role: 'consultant' },
    request: 'change-role',
    base: previous.revision
  });
  const month = h.call('month', { employee, month: '2026-11' }, email);
  assert.equal(month.entries[0].earn, 0);
  assert.equal(Object.keys(month.traces).length, 0);
  assert.equal(h.db.get('entries/' + employee + '~' + date).value.earn, 2);
  assert.equal(h.call('exportTimesheet', { employee, year: 2026 }, email).rows[date].earned, 0);
  assert.throws(
    () =>
      h.call('sendEmail', {
        kind: 'monthly',
        request: 'bad-summary',
        audience: 'selected',
        ids: [employee]
      }),
    /Choose/
  );
  const all = h.call('sendEmail', { kind: 'monthly', request: 'team-summary', audience: 'all' });
  assert.equal(all.count, 2);
  lib.dispatchNotices_();
  assert.equal(h.db.get('mail/manual~prior-summary~' + employee).value.state, 'skipped');
  assert.equal(h.db.get('mail/monthly~2026-12~' + employee), null);
  assert.ok(h.deliveries.every((m) => m.to !== email || !/leave summary/i.test(m.subject)));
});
