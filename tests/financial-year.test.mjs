import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, lib } from '../tools/harness.mjs';

test('March reminders, automatic April opening and later holiday review are independent of HR attendance', () => {
  const { ctx, db, call, uid } = harness('2027-02-28');
  const hr = 'hr-team@example.org',
    staff = 'staff-one@example.org';
  call('policy', {
    request: uid(),
    base: 0,
    reason: 'Recorded holiday dates',
    holidays: { '2026-10-20': 'Earlier festival', '2027-04-14': 'Ambedkar Jayanti' }
  });
  const boot = (email) => call('bootstrap', {}, email);
  assert.equal(boot(hr).yearReminder, null);
  ctx.today = () => '2027-03-01';
  assert.equal(boot(hr).yearReminder.year, 2027);
  assert.equal(boot(staff).yearReminder, null);
  ctx.today = () => '2027-03-31';
  assert.equal(boot(hr).yearReminder.opened, false);
  ctx.today = () => '2027-04-01';
  const original = db.get('config/policy').value;
  lib.ensureFinancialYear_(ctx);
  const opened = db.get('config/policy');
  assert.equal(opened.value.financialYears[2027].state, 'automatic');
  assert.deepEqual(opened.value.holidays, original.holidays);
  assert.deepEqual(opened.value.versions, original.versions);
  assert.equal(boot(hr).yearReminder.opened, true);
  boot(staff);
  lib.ensureFinancialYear_(ctx);
  assert.equal(db.get('config/policy').token, opened.token);
  const args = {
    request: uid(),
    year: 2027,
    base: opened.value.revision,
    holidays: [
      { date: '2027-04-14', name: 'Ambedkar Jayanti' },
      { date: '2027-08-15', name: 'Independence Day' }
    ]
  };
  assert.throws(() => call('financialYear', args, staff), /HR access/);
  assert.throws(
    () => call('financialYear', { ...args, holidays: [{ date: '2027-03-30', name: 'Outside' }] }, hr),
    /within this financial/
  );
  assert.throws(
    () => call('financialYear', { ...args, holidays: [args.holidays[0], args.holidays[0]] }, hr),
    /unique/
  );
  call('financialYear', args, hr);
  call('financialYear', args, hr);
  assert.throws(() => call('financialYear', { ...args, request: uid() }, hr), /Settings changed/);
  assert.equal(boot(hr).yearReminder, null);
  assert.equal(db.get('config/policy').value.holidays['2026-10-20'], 'Earlier festival');
  assert.equal(db.get('config/policy').value.holidays['2027-10-20'], undefined);
  assert.equal(
    call('month', { employee: 'staff-one', month: '2027-08' }, staff).labels['2027-08-15'],
    'Independence Day'
  );
  assert.equal(db.get('audit/' + args.request).value.actor, 'hr-team');
});

test('advance confirmation survives rollover and the first ordinary staff visit can open the year', () => {
  const { ctx, db, call, uid } = harness('2028-02-29');
  assert.equal(call('bootstrap').yearReminder, null);
  ctx.today = () => '2028-03-01';
  call('financialYear', { request: uid(), base: 0, year: 2028, holidays: [] });
  assert.equal(call('bootstrap').yearReminder, null);
  const token = db.get('config/policy').token;
  ctx.today = () => '2028-04-01';
  call('bootstrap', {}, 'staff-one@example.org');
  assert.equal(db.get('config/policy').token, token);
  ctx.today = () => '2029-04-01';
  const packet = call('bootstrap', { calendar: true }, 'staff-one@example.org');
  assert.equal(packet.calendar.month, '2029-04');
  assert.equal(packet.calendar.employee, 'staff-one');
  assert.ok(packet.calendar.data.years.includes(2029));
  assert.equal(db.get('config/policy').value.financialYears[2029].state, 'automatic');
});

test('only unused credit expires after the final valid day, and it belongs to the year of expiry', () => {
  const { call, uid } = harness();
  function save(date, patch, previous = {}) {
    return call(
      'saveDay',
      {
        employee: 'staff-one',
        date,
        patch,
        base: Object.fromEntries(Object.keys(patch).map((k) => [k, previous[k] || ''])),
        request: uid()
      },
      'staff-one@example.org'
    );
  }
  save('2026-02-07', { checkIn: '08:00', checkOut: '12:00' });
  save('2026-02-14', { checkIn: '08:00', checkOut: '12:00' });
  save('2026-03-01', { leave: 'comp:2' });
  save('2026-03-02', { leave: 'comp:1' });
  const finalDay = lib.addDays_('2026-02-14', 60);
  const row = (date) =>
    call('dashboard', { date }, 'staff-two@example.org').find((p) => p.person.id === 'staff-one');
  assert.equal(row(finalDay).comp, 0.5);
  assert.equal(row(finalDay).detail.comp.expired, 0);
  const expires = lib.addDays_(finalDay, 1),
    comp = row(expires).detail.comp;
  assert.equal(comp.expired, 0.5);
  assert.equal(comp.expiredCredits.length, 1);
  assert.equal(comp.expiredCredits[0].date, '2026-02-14');
  assert.equal(comp.expiredCredits[0].expiredOn, expires);
  assert.equal(row(expires).comp, 0);
  save('2026-03-02', { leave: 'comp:2' }, { leave: 'comp:1' });
  assert.equal(row(expires).detail.comp.expired, 0);
});

test('directory provides work contacts and annual dates without disclosing years or inactive timesheets to peers', () => {
  const { call, uid } = harness();
  const person = call('admin').people.find((p) => p.id === 'staff-two');
  call('person', {
    request: uid(),
    base: person.revision,
    person: {
      ...person,
      birthday: '1988-02-29',
      anniversary: '2021-10-11',
      supervisor: 'mentor@example.org, private@external.org'
    }
  });
  const packet = call(
    'bootstrap',
    { calendar: true, employee: person.id, date: '2026-12-04' },
    'staff-one@example.org'
  );
  const profile = packet.people.find((p) => p.id === person.id);
  assert.equal(profile.birthday, '02-29');
  assert.equal(profile.anniversary, '10-11');
  assert.equal(profile.workEmail, person.email);
  assert.equal(profile.supervisorEmail, 'mentor@example.org');
  assert.equal(packet.calendar.data.editable, false);
  const updated = call('admin').people.find((p) => p.id === person.id);
  call('person', { request: uid(), base: updated.revision, person: { ...updated, active: false } });
  assert.ok(!call('bootstrap', {}, 'staff-one@example.org').people.some((p) => p.id === person.id));
  assert.equal(
    call('bootstrap', {}, 'hr-team@example.org').people.find((p) => p.id === person.id).active,
    false
  );
});
