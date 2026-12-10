'use strict';

const DAY_MS = 86400000;
const BANKS = ['casual', 'care', 'comp'];
const ENTRY_FIELDS = ['checkIn', 'checkOut', 'activities', 'leave', 'reflection'];
const EMPTY_DAY = { checkIn: '', checkOut: '', activities: '', leave: '', reflection: '' };

function problem_(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}
function isoDate_(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < '1900-01-01' ||
    value > '2200-12-31'
  ) {
    problem_('invalid', 'Choose a valid calendar date.');
  }
  const parsed = new Date(value + 'T00:00:00Z');
  if (isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
    problem_('invalid', 'Choose a valid calendar date.');
  return value;
}
function addDays_(date, n) {
  return new Date(Date.parse(date + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
}
function fiscal_(date) {
  return Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
}
function monthStart_(date) {
  return date.slice(0, 7) + '-01';
}
function addMonths_(date, count) {
  const d = new Date(date + 'T00:00:00Z');
  const original = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + count);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(original, last));
  return d.toISOString().slice(0, 10);
}
function cleanText_(v, max, label) {
  if (typeof v !== 'string' || v.length > max) problem_('invalid', label + ' is too long or invalid.');
  return v.replace(/\r\n?/g, '\n');
}
function integer_(v, min, max, label) {
  if (!Number.isInteger(v) || v < min || v > max)
    problem_('invalid', 'Check the value for ' + label + '.');
  return v;
}
function normalDay_(v) {
  const out = {};
  for (const field of ENTRY_FIELDS)
    out[field] = cleanText_(
      v[field] === undefined ? '' : v[field],
      field === 'activities' ? 12000 : field === 'reflection' ? 3000 : 64,
      field
    );
  for (const key of ['checkIn', 'checkOut']) {
    if (out[key] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(out[key]))
      problem_('invalid', 'Enter a time using hours and minutes.');
  }
  if (out.leave && !/^[a-z][a-z0-9_-]{0,31}:(1|2)$/.test(out.leave))
    problem_('invalid', 'Choose a full or half day of leave.');
  return out;
}
function minutes_(entry) {
  if (!entry.checkIn || !entry.checkOut) return null;
  const value = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const elapsed = value(entry.checkOut) - value(entry.checkIn);
  return elapsed > 0 ? elapsed : null;
}
function initialPolicy_() {
  return {
    versions: [
      {
        from: '1900-01-01',
        halfMinutes: 180,
        fullMinutes: 240,
        residentialMinutes: 1439,
        expiryDays: 60,
        probationMonths: 3,
        careAnnual: 12,
        casualAnnual: 12,
        types: { casual: 'Casual Leave', care: 'Care Leave', comp: 'Comp Off' }
      }
    ],
    holidays: {},
    instructions: ''
  };
}
function policyFor_(settings, date) {
  let result = settings.versions[0];
  for (const v of settings.versions) if (v.from <= date && v.from >= result.from) result = v;
  return result;
}
function dayEvent_(day, date, policy, holiday, oldEvent) {
  const m = minutes_(day);
  const weekend = [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay());
  let earn = 0;
  if (m !== null)
    earn =
      weekend || holiday
        ? m >= policy.fullMinutes
          ? 2
          : m >= policy.halfMinutes
            ? 1
            : 0
        : m >= policy.residentialMinutes
          ? 1
          : 0;
  const ev = { earn, leave: day.leave, expiry: policy.expiryDays, rule: policy.from };
  // Imported or HR-confirmed historical amounts keep their evidence until HR revises them.
  if (oldEvent && oldEvent.verifiedEarn !== undefined) {
    ev.verifiedEarn = oldEvent.verifiedEarn;
    ev.earn = oldEvent.verifiedEarn;
  }
  if (oldEvent && oldEvent.usePlan !== undefined && oldEvent.leave === day.leave)
    ev.usePlan = oldEvent.usePlan;
  if (oldEvent && oldEvent.settlePlan !== undefined) ev.settlePlan = oldEvent.settlePlan;
  return ev;
}
function probationEnd_(person, rule) {
  return person.probationEnd || (person.joined ? addMonths_(person.joined, rule.probationMonths) : '');
}
function leaveEligible_(person) {
  return !['consultant', 'volunteer'].includes(person.role);
}
function casualEligible_(person, rule, date) {
  return leaveEligible_(person) && person.role !== 'intern' && date >= probationEnd_(person, rule);
}
function employmentType_(person, rule, date) {
  if (!person.active) return 'inactive';
  if (!leaveEligible_(person) || person.role === 'intern') return 'active';
  return date < probationEnd_(person, rule) ? 'probation' : 'active';
}
function entitlements_(person, policy, date) {
  const out = { casual: 0, care: 0 };
  if (!leaveEligible_(person) || !person.joined || person.joined > date) return out;
  const end = person.ended && person.ended < date ? person.ended : date;
  const first = fiscal_(date) + '-04-01';
  if (end < first) return out;
  for (
    let m = monthStart_(person.joined > first ? person.joined : first);
    m <= end;
    m = addMonths_(m, 1)
  ) {
    const config = policyFor_(policy, m);
    out.care += config.careAnnual / 12;
    if (casualEligible_(person, config, m)) out.casual += config.casualAnnual / 12;
  }
  return out;
}
function blanksBook_(id, fy) {
  return { employee: id, fy, events: {}, adjustments: {}, traces: {} };
}
function bookEvent_(books, date) {
  const b = books[fiscal_(date)];
  return b && b.events[date];
}

// Store comp-off amounts as integer half-days. The original bookings remain identifiable
// after a correction, expiry, fiscal year change or later repayment of a shortfall.
function projectLedger_(books, asOf) {
  const events = [];
  for (const b of Object.values(books)) {
    for (const [date, e] of Object.entries(b.events))
      if (date <= asOf) events.push({ id: date, date, e });
    for (const [id, a] of Object.entries(b.adjustments))
      if (a.date <= asOf) events.push({ id, date: a.date, a });
  }
  events.sort(
    (a, b) => a.date.localeCompare(b.date) || Number(!!a.a) - Number(!!b.a) || a.id.localeCompare(b.id)
  );
  const credits = [],
    debts = [],
    traces = {},
    paid = { casual: 0, care: 0 },
    adjusted = { casual: 0, care: 0 };
  const year = fiscal_(asOf);
  function trace(id) {
    return (
      traces[id] || (traces[id] = { earned: 0, used: 0, allocations: [], settlements: [], shortfall: 0 })
    );
  }
  function allocate(pool, plan, amount, consume) {
    const byId = new Map(pool.map((x) => [x.id, x]));
    const choices =
      plan === undefined || plan === null ? pool.map((x) => ({ id: x.id, units: x.left })) : plan;
    for (const choice of choices) {
      const item = byId.get(choice.id);
      if (!item || !amount) continue;
      const take = Math.min(amount, item.left, choice.units);
      if (take > 0) {
        item.left -= take;
        amount -= take;
        consume(item, take);
      }
    }
    return amount;
  }
  function grant(id, date, units, expiry, plan) {
    if (!units) return;
    const t = trace(id);
    t.earned += units;
    const left = allocate(debts, plan, units, (d, n) => {
      t.settlements.push({ id: d.id, units: n });
    });
    credits.push({ id, date, expires: addDays_(date, expiry), left });
  }
  function use(id, date, units, plan) {
    if (!units) return;
    const t = trace(id);
    t.used += units;
    t.shortfall = allocate(
      credits.filter((c) => c.date <= date && c.expires >= date),
      plan,
      units,
      (c, n) => t.allocations.push({ id: c.id, units: n })
    );
    if (t.shortfall) debts.push({ id, date, left: t.shortfall });
  }
  for (const item of events) {
    const { id, date, e, a } = item;
    if (e) {
      grant(id, date, e.earn, e.expiry, e.settlePlan);
      if (e.leave) {
        const [bank, n] = e.leave.split(':');
        if (bank === 'comp') use(id, date, Number(n), e.usePlan);
        else if (Object.hasOwn(paid, bank) && fiscal_(date) === year) paid[bank] += Number(n);
      }
    } else if (a.bank === 'comp') {
      if (a.units > 0) grant(id, date, a.units, a.expiry, a.settlePlan);
      else use(id, date, -a.units, a.usePlan);
    } else if (Object.hasOwn(adjusted, a.bank) && fiscal_(date) === year) adjusted[a.bank] += a.units;
  }
  const available = credits.filter((c) => c.left && c.expires >= asOf),
    expired = credits
      .filter((c) => c.left && c.expires < asOf)
      .map((c) => ({ ...c, expiredOn: addDays_(c.expires, 1) })),
    outstanding = debts.filter((d) => d.left);
  const sum = (list) => list.reduce((n, item) => n + item.left, 0);
  return {
    traces,
    available,
    expired,
    outstanding,
    comp: (sum(available) - sum(outstanding)) / 2,
    paid,
    adjusted
  };
}
function balance_(person, settings, books, asOf) {
  const ledger = projectLedger_(books, asOf),
    earn = entitlements_(person, settings, asOf);
  const net = (bank) =>
    Math.round((earn[bank] + (ledger.adjusted[bank] - ledger.paid[bank]) / 2) * 100) / 100;
  const detail = {};
  for (const bank of ['casual', 'care'])
    detail[bank] = {
      earned: Math.round(earn[bank] * 100) / 100,
      used: ledger.paid[bank] / 2,
      adjusted: ledger.adjusted[bank] / 2
    };
  const yearBook = books[fiscal_(asOf)] || { events: {}, adjustments: {} };
  const thisYear = Object.entries(yearBook.events)
    .filter(([d]) => d <= asOf)
    .map(([, e]) => e);
  const adjustments = Object.values(yearBook.adjustments).filter(
    (a) => a.bank === 'comp' && a.date <= asOf
  );
  detail.comp = {
    expiredCredits: ledger.expired
      .filter((c) => fiscal_(c.expiredOn) === fiscal_(asOf))
      .map((c) => ({ date: c.date, expiredOn: c.expiredOn, days: c.left / 2 })),
    earned: thisYear.reduce((n, e) => n + e.earn / 2, 0),
    used: thisYear.reduce(
      (n, e) => n + (e.leave?.startsWith('comp:') ? Number(e.leave.split(':')[1]) / 2 : 0),
      0
    ),
    adjusted: adjustments.reduce((n, a) => n + a.units / 2, 0),
    shortfall: ledger.outstanding.reduce((n, d) => n + d.left / 2, 0)
  };
  detail.comp.expired = detail.comp.expiredCredits.reduce((n, c) => n + c.days, 0);
  return { casual: net('casual'), care: net('care'), comp: ledger.comp, asOf, detail };
}
