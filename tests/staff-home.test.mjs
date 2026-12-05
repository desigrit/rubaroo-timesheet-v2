import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, lib } from '../tools/harness.mjs';
import { platform } from '../tools/mock-platform.mjs';
test('probation keeps other leave available and applies Casual Leave by date across confirmation', () => {
  const { call, uid } = harness('2026-06-15'),
    id = 'starter',
    email = 'starter@example.org';
  call('person', {
    request: id,
    person: { name: 'Starter', email, joined: '2026-04-15', employmentType: 'probation' }
  });
  const get = () => call('admin').people.find((p) => p.id === id);
  assert.equal(get().employmentType, 'probation');
  assert.equal(get().casualFrom, '2026-07-15');
  const book = (date, leave) =>
    call(
      'saveDay',
      { employee: id, date, base: { leave: '' }, patch: { leave }, request: uid() },
      email
    );
  assert.throws(() => book('2026-07-14', 'casual:1'), /15 Jul/);
  book('2026-07-14', 'care:1');
  book('2026-07-15', 'casual:2');
  const p = get();
  call('person', { request: uid(), base: p.revision, person: { ...p, employmentType: 'active' } });
  assert.throws(() => book('2026-06-14', 'casual:2'), /15 Jun/);
  book('2026-06-15', 'casual:1');
});
test('manual email uses private per-person deliveries, permission checks, templates and a stable receipt', () => {
  const { ctx, db, call, deliveries } = platform('2026-12-04');
  const settings = call('admin').emailSettings;
  const send = {
    request: 'send-one',
    kind: 'monthly',
    audience: 'selected',
    ids: ['staff-two', 'staff-two']
  };
  assert.throws(() => call('sendEmail', send, 'staff-one@example.org'), /HR access/);
  const next = {
    ...settings,
    summaryBody: 'Hello {name}\n{balances}\n{timesheet}',
    welcome: { ...settings.welcome, enabled: false }
  };
  call('emailSettings', { request: 'config', base: 0, settings: next });
  assert.equal(call('sendEmail', send).count, 1);
  assert.equal(call('sendEmail', send).count, 1);
  assert.throws(() => call('sendEmail', { ...send, ids: ['staff-one'] }), /already/);
  lib.dispatchNotices_();
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].to, 'staff-two@example.org');
  assert.match(deliveries[0].body, /Hello Programme Associate\nCasual Leave/);
  assert.equal(call('emailHistory').rows.find((m) => m.id.startsWith('manual')).state, 'sent');
  assert.equal(call('sendEmail', { request: 'send-all', kind: 'annual', audience: 'all' }).count, 3);
  for (const n of [1, 2, 3]) {
    const id = 'scheduled-' + n;
    call('person', {
      request: id,
      person: { name: id, email: id + '@example.org', joined: ctx.today() }
    });
    assert.equal(db.get('mail/welcome~' + id), null);
  }
});
test('monthly and annual schedules use IST, skip disabled mail and enqueue each cycle once', () => {
  const h = harness('2027-04-01'),
    settings = lib.mailSettings_(h.db),
    people = h.db.get('config/roster').value.people;
  let now = '2027-04-01T03:29:00Z';
  h.ctx.now = () => now;
  const run = () => lib.calendarEmails_(h.ctx, settings, people);
  run();
  assert.equal(h.db.where('mail', 'kind', 'annual').length, 0);
  now = '2027-04-01T03:30:00Z';
  settings.monthly.enabled = false;
  run();
  run();
  assert.equal(h.db.where('mail', 'kind', 'annual').length, 3);
  assert.equal(h.db.where('mail', 'kind', 'monthly').length, 0);
  assert.equal(
    lib.welcomeTime_({ joined: '2027-04-01' }, { timing: 'joining', days: 2, time: '09:15' }),
    '2027-04-03T03:45:00.000Z'
  );
});
test('meetings are personal, and only a saved leave entry can be shared with HR Calendar', () => {
  const h = harness(),
    employee = 'staff-one',
    email = employee + '@example.org',
    date = '2026-12-04',
    writes = [];
  h.ctx.meetings = (p, d) => ({
    state: 'ready',
    events: [{ title: p.id, start: d + 'T12:00:00+05:30' }]
  });
  h.ctx.writeLeaveCalendar = (m, u, data) => {
    writes.push({ m, u, data });
    return { status: 200, data: { htmlLink: 'https://calendar.google.com/calendar/event?eid=sample' } };
  };
  assert.equal(h.call('meetings', { employee, date }, email).events[0].title, employee);
  assert.throws(() => h.call('meetings', { employee, date }), /Only the owner/);
  assert.throws(() => h.call('leaveCalendarEvent', { employee, date }, email), /save leave/);
  h.call(
    'saveDay',
    { employee, date, request: h.uid(), base: { leave: '' }, patch: { leave: 'care:1' } },
    email
  );
  assert.throws(
    () => h.call('leaveCalendarEvent', { employee, date }, 'staff-two@example.org'),
    /HR access/
  );
  h.call('leaveCalendarEvent', { employee, date }, email);
  assert.equal(writes[0].data.end.date, '2026-12-05');
  assert.match(writes[0].data.summary, /Half-day leave/);
  assert.doesNotMatch(writes[0].data.summary, /Care/i);
  assert.match(writes[0].u, /sendUpdates=none/);
  h.call('leaveCalendarEvent', { employee, date, remove: true }, email);
  assert.equal(writes[1].m, 'delete');
});
test('PDF contains the selected financial year and preserves escaped activity and reflection text', () => {
  const h = harness(),
    employee = 'staff-two',
    date = '2026-06-30';
  let html;
  h.ctx.pdf = (input) => {
    html = input;
    return 'PDF result';
  };
  h.call(
    'saveDay',
    {
      employee,
      date,
      request: h.uid(),
      base: { activities: '', reflection: '' },
      patch: { activities: '<Workshop>', reflection: 'Team & partners' }
    },
    employee + '@example.org'
  );
  assert.equal(
    h.call('exportTimesheet', { employee, year: 2026, format: 'pdf' }, 'staff-one@example.org').pdf,
    'PDF result'
  );
  assert.match(html, /&lt;Workshop&gt;/);
  assert.match(html, /Team &amp; partners/);
  assert.match(html, /March 2027/);
  assert.equal((html.match(/<section>/g) || []).length, 12);
  assert.doesNotMatch(html, /April 2027/);
});
