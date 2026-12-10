'use strict';

const HR_LEAVE_CALENDAR_ =
  'c_bf778b32552523f14641c6fa6044776c2608032c36eac27fd35b53ad7b6cce98@group.calendar.google.com';
const EMAIL_DEFAULTS_ = {
  revision: 0,
  welcome: { enabled: true, timing: 'immediate', days: 0, time: '09:00' },
  monthly: { enabled: true, day: 1, time: '09:00' },
  annual: { enabled: true, day: 1, time: '09:00' },
  welcomeBody:
    'Hello {name},\n\nOpen your timesheet to record your hours, activities and leave. Your entries save as you type.\n\n{timesheet}\n\nRubaroo People Team',
  summaryBody:
    'Hello {name},\n\nYour leave balances on {date}\n\n{balances}\n\n{timesheet}\n\nReply to the People Team if an entry needs a correction.'
};
function mailSettings_(db) {
  return { ...cloned_(EMAIL_DEFAULTS_), ...db.get('config/email')?.value };
}
function emailAction_(ctx, method, a, actor, people, policy) {
  reqHR_(actor);
  if (method === 'emailHistory') {
    const cursor = a.cursor;
    if (cursor && (!/^[\w~-]{1,185}$/.test(cursor.id) || !Number.isFinite(Date.parse(cursor.created))))
      problem_('invalid', 'Choose a valid page of email history.');
    const rows = ctx.db.recent('mail', 'created', 31, cursor);
    return {
      rows: rows.slice(0, 30).map(mailHistoryRow_),
      next: rows.length > 30 ? { id: rows[29].path.slice(5), created: rows[29].value.created } : null
    };
  }
  const id = key_(a.request);
  const path = 'audit/' + id;
  const signature = ctx.hash(
    JSON.stringify([method, a.settings || null, a.kind || '', a.audience || '', a.ids || []])
  );
  const receipt = ctx.db.get(path);
  if (receipt) {
    if (receipt.value.signature !== signature || receipt.value.actor !== actor.id)
      problem_('conflict', 'This request has already been used.');
    return receipt.value.result;
  }
  let result,
    writes = [];
  if (method === 'emailSettings') {
    const record = ctx.db.get('config/email'),
      current = mailSettings_(ctx.db),
      input = a.settings || {};
    if (current.revision !== a.base)
      problem_('conflict', 'Email settings changed. Reopen this pane before saving.');
    const next = { revision: current.revision + 1 };
    for (const kind of ['welcome', 'monthly', 'annual']) {
      const v = input[kind];
      if (typeof v?.enabled !== 'boolean' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time))
        problem_('invalid', 'Enter a valid time in India Standard Time.');
      next[kind] = { enabled: v.enabled, time: v.time };
      if (kind === 'welcome') {
        if (!['immediate', 'joining'].includes(v.timing))
          problem_('invalid', 'Choose when to welcome new staff.');
        Object.assign(next[kind], {
          timing: v.timing,
          days: integer_(v.days, 0, 60, 'days after joining')
        });
      } else next[kind].day = integer_(v.day, 1, kind === 'annual' ? 30 : 31, 'day of month');
    }
    for (const key of ['welcomeBody', 'summaryBody']) {
      const body = cleanText_(input[key] || '', 6000, 'Email body').trim();
      if (!body || /\{(?!name\}|date\}|timesheet\}|balances\}|financialYear\})[^{}]*\}/.test(body))
        problem_('invalid', 'Use the available placeholders and enter an email body.');
      next[key] = body;
    }
    writes.push(put_('config/email', next, record));
    result = { settings: next };
  } else {
    if (!['welcome', 'monthly', 'annual'].includes(a.kind) || !['all', 'selected'].includes(a.audience))
      problem_('invalid', 'Choose an email and its recipients.');
    const eligible = people.filter(
      (p) => p.active && p.hasTimesheet !== false && (a.kind !== 'monthly' || leaveEligible_(p))
    );
    const ids =
      a.audience === 'all'
        ? eligible.map((p) => p.id)
        : Array.isArray(a.ids)
          ? [...new Set(a.ids.map(key_))]
          : [];
    if (!ids.length || ids.length > 450 || ids.some((id) => !eligible.some((p) => p.id === id)))
      problem_('invalid', 'Choose at least one active staff member with a timesheet.');
    for (const id_ of ids) {
      const person = eligible.find((p) => p.id === id_);
      writes.push(
        put_(
          'mail/manual~' + id + '~' + id_,
          emailNotice_(ctx, a.kind, person, ctx.today(), policy, 'manual'),
          null
        )
      );
    }
    result = { count: ids.length };
  }
  ctx.db.commit([
    ...writes,
    put_(
      path,
      {
        actor: actor.id,
        employee: 'org',
        kind: method,
        signature,
        at: ctx.now(),
        date: ctx.today(),
        reason: method === 'emailSettings' ? 'Updated email preferences' : 'Queued staff emails',
        result
      },
      null
    )
  ]);
  return result;
}
function mailHistoryRow_(row) {
  const m = row.value;
  return {
    id: row.path.slice(5),
    kind: m.kind,
    state: m.state,
    date: m.created,
    delivered: m.delivered || '',
    origin: m.origin || 'automatic',
    employee: m.employee
  };
}
function emailNotice_(ctx, kind, person, date, policy, origin = 'automatic') {
  const msg = {
    kind,
    employee: person.id,
    date,
    recipients: [person.email],
    state: 'pending',
    created: ctx.now(),
    attempts: 0,
    origin
  };
  if (kind === 'monthly')
    msg.balances = balance_(person, policy, getBooks_(ctx.db, person.id).books, date);
  if (kind === 'welcome')
    msg.cc = [
      ...new Set(
        (person.supervisor || '')
          .split(',')
          .concat(ctx.cc || [])
          .map(email_)
          .filter((s) => s && s !== person.email)
      )
    ];
  return msg;
}
function welcomeTime_(person, settings) {
  return settings.timing === 'joining'
    ? new Date(addDays_(person.joined, settings.days) + 'T' + settings.time + ':00+05:30').toISOString()
    : '';
}
function calendarEmails_(ctx, settings, people) {
  const date = ctx.today(),
    month = date.slice(0, 7);
  const time = new Date(Date.parse(ctx.now()) + 19800000).toISOString().slice(11, 16);
  const last = Number(addDays_(addMonths_(month + '-01', 1), -1).slice(-2));
  for (const kind of ['monthly', 'annual']) {
    const rule = settings[kind];
    if (
      !rule.enabled ||
      (kind === 'annual' && date.slice(5, 7) !== '04') ||
      Number(date.slice(-2)) !== Math.min(rule.day, last) ||
      time < rule.time
    )
      continue;
    const period = kind === 'annual' ? date.slice(0, 4) : month;
    const marker = 'ops/email~' + kind + '~' + period;
    if (ctx.db.get(marker)) continue;
    const policy = ctx.db.get('config/policy').value,
      writes = [];
    for (const person of people.filter(
      (p) =>
        p.active &&
        p.hasTimesheet !== false &&
        p.joined <= date &&
        (kind !== 'monthly' || leaveEligible_(p))
    )) {
      const path = 'mail/' + kind + '~' + period + '~' + person.id;
      if (!ctx.db.get(path))
        writes.push(put_(path, emailNotice_(ctx, kind, person, date, policy), null));
    }
    try {
      ctx.db.commit([...writes, put_(marker, { at: ctx.now() }, null)]);
    } catch (e) {
      if (e.code !== 'busy') throw e;
    }
  }
}
function templateMessage_(ctx, m, p, settings) {
  const fullDate = indiaDate_(m.date || ctx.today());
  const year = fiscal_(m.date || ctx.today());
  const values = {
    name: p.name,
    timesheet: ctx.url + '?employee=' + encodeURIComponent(p.id),
    date: fullDate,
    financialYear: year + '–' + String(year + 1).slice(-2),
    balances: ''
  };
  if (m.kind === 'monthly')
    values.balances = [
      ['casual', 'Casual Leave'],
      ['care', 'Care Leave'],
      ['comp', 'Comp-off']
    ]
      .map(([k, label]) => {
        const b = m.balances,
          d = b.detail?.[k];
        return (
          label +
          ': ' +
          b[k] +
          (Math.abs(b[k]) === 1 ? ' day' : ' days') +
          ' available' +
          (d ? ' (' + d.earned + ' earned, ' + d.used + ' used this financial year)' : '')
        );
      })
      .join('\n');
  let body =
    m.kind === 'welcome'
      ? settings.welcomeBody
      : m.kind === 'monthly'
        ? settings.summaryBody
        : 'Hello {name},\n\nYour timesheet for FY {financialYear} is open. Use it to record your hours, activities and leave.\n\n{timesheet}\n\nRubaroo People Team';
  if (
    !leaveEligible_(p) &&
    (m.kind === 'annual' || (m.kind === 'welcome' && body === EMAIL_DEFAULTS_.welcomeBody))
  )
    body = body.replace('hours, activities and leave', 'hours and activities');
  const subject =
    m.kind === 'welcome'
      ? 'Your Rubaroo timesheet is ready'
      : m.kind === 'annual'
        ? 'Your Rubaroo timesheet for FY ' + values.financialYear
        : 'Your Rubaroo leave summary for ' + indiaDate_(m.date, { month: 'long', year: 'numeric' });
  return {
    subject,
    body: body.replace(/\{(name|timesheet|date|balances|financialYear)\}/g, (_, k) => values[k])
  };
}
