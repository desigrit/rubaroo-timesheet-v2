'use strict';

function key_(v) {
  if (
    typeof v !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(v) ||
    ['constructor', 'prototype'].includes(v)
  )
    problem_('invalid', 'Invalid record identifier.');
  return v;
}
function email_(s) {
  return String(s || '')
    .trim()
    .toLowerCase();
}
function fieldEmail_(s) {
  return /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(s);
}
function cloned_(x) {
  return JSON.parse(JSON.stringify(x));
}
function equalObjects_(a, b) {
  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((k) => [k, canonical(value[k])])
      );
    }
    return value;
  }
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
function peoplePublic_(p, domain) {
  const workContact = (address) => fieldEmail_(address) && email_(address).split('@')[1] === domain;
  return {
    id: p.id,
    name: p.name,
    hasTimesheet: p.hasTimesheet !== false,
    position: p.position || '',
    workEmail: workContact(p.email || '') ? p.email : '',
    joined: p.joined || '',
    birthday: (p.birthday || '').slice(-5),
    anniversary: (p.anniversary || '').slice(-5),
    supervisorEmail: (p.supervisor || '').split(',').map(email_).filter(workContact).join(', '),
    supervisor: p.supervisorName || '',
    mentor: p.mentor || '',
    active: p.active
  };
}
function hr_(actor) {
  return actor.role === 'hr' || actor.role === 'owner';
}
function ownTimesheetOnly_(actor) {
  return !hr_(actor) && actor.role !== 'staff';
}
function dashboardAccess_(actor) {
  return !ownTimesheetOnly_(actor) || (actor.role === 'intern' && actor.hasTimesheet !== false);
}
function canOpenTimesheet_(actor, person) {
  return (
    person.hasTimesheet !== false &&
    (person.active || hr_(actor)) &&
    (person.id === actor.id || !ownTimesheetOnly_(actor))
  );
}
function requireLeave_(person) {
  if (!leaveEligible_(person)) problem_('forbidden', 'This role is not eligible for leave or comp-off.');
  return person;
}
function reqHR_(actor) {
  if (!hr_(actor)) problem_('forbidden', 'HR access is required.');
}
function reqReason_(s) {
  if (!cleanText_(s || '', 600, 'Reason').trim())
    problem_('reason', 'Enter a reason for the correction.');
}
function put_(path, value, original) {
  return { path, value, token: original ? original.token : null };
}
function getBooks_(db, id) {
  const guard = db.get('ops/ledger~' + id),
    rows = db.prefix('books', id + '~'),
    books = {},
    original = {};
  for (const row of rows) {
    books[row.value.fy] = cloned_(row.value);
    original[row.value.fy] = row;
  }
  return { books, original, guard };
}
function traceChanges_(previous, books) {
  const after = Object.assign({}, ...Object.values(books).map((b) => b.traces || {}));
  const changes = [];
  for (const id of new Set([...Object.keys(previous.traces), ...Object.keys(after)])) {
    const before = previous.traces[id] || null,
      next = after[id] || null;
    if (!equalObjects_(before, next)) changes.push({ id, before, after: next });
  }
  return changes;
}
function bookWrites_(ctx, person, settings, archive, previous, request, date, notify) {
  const { books, original } = archive,
    ledger = projectLedger_(books, '2200-12-31');
  for (const b of Object.values(books)) b.traces = {};
  const beforeBooks = Object.fromEntries(
    Object.entries(original).map(([year, record]) => [year, record.value])
  );
  const writes = [
    put_('ops/ledger~' + person.id, { version: (archive.guard?.value.version || 0) + 1 }, archive.guard)
  ];
  for (const [id, t] of Object.entries(ledger.traces)) {
    let eventDate = id;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(id)) {
      const ownerBook = Object.values(books).find((b) => Object.hasOwn(b.adjustments, id));
      if (!ownerBook) continue;
      eventDate = ownerBook.adjustments[id].date;
    }
    books[fiscal_(eventDate)].traces[id] = t;
    const old = previous.traces[id];
    if (
      notify &&
      t.shortfall > 0 &&
      (!old || old.shortfall < t.shortfall) &&
      t.used &&
      /^\d{4}-\d{2}-\d{2}$/.test(id)
    ) {
      const after = balance_(person, settings, books, eventDate).comp;
      const msg = {
        kind: 'shortfall',
        employee: person.id,
        date: eventDate,
        used: t.used / 2,
        before: balance_(person, settings, beforeBooks, eventDate).comp,
        after,
        recipients: [...new Set([person.email, ctx.hrEmail])],
        state: 'pending',
        created: ctx.now(),
        attempts: 0
      };
      writes.push(put_('mail/' + request + '~' + id, msg, null));
    }
  }
  for (const [fy, b] of Object.entries(books)) {
    if (!original[fy] || !equalObjects_(original[fy].value, b))
      writes.push(put_('books/' + person.id + '~' + fy, b, original[fy]));
  }
  return writes;
}
function yearReminder_(settings, today) {
  const fy = fiscal_(today),
    month = today.slice(5, 7);
  const target = month === '03' ? fy + 1 : fy;
  if (month !== '03' && month !== '04') return null;
  if (settings.financialYears?.[target]?.state === 'confirmed') return null;
  return { year: target, opened: month === '04' };
}
function ensureFinancialYear_(ctx, original) {
  const year = fiscal_(ctx.today());
  for (let attempt = 0; attempt < 3; attempt++) {
    const record = original || ctx.db.get('config/policy');
    if (!record) problem_('setup', 'Set up the leave policy first.');
    if (record.value.financialYears?.[year]) return record.value;
    const value = {
      ...record.value,
      financialYears: {
        ...record.value.financialYears,
        [year]: { state: 'automatic', createdAt: ctx.now(), createdBy: 'system' }
      }
    };
    try {
      ctx.db.commit([put_('config/policy', value, record)]);
      return value;
    } catch (error) {
      if (error.code !== 'busy' || attempt === 2) throw error;
      original = null;
    }
  }
}
function appService_(ctx) {
  const db = ctx.db,
    today = ctx.today();
  function access_(roster) {
    const email = email_(ctx.email);
    if (!roster && email && email === ctx.owner)
      problem_('uninitialised', 'A maintainer must finish setup.');
    const actor = roster && roster.value.people.find((p) => p.email === email && p.active);
    if (!fieldEmail_(email) || email.split('@')[1] !== ctx.domain || !actor)
      problem_('forbidden', 'Sign in with an active Rubaroo Workspace account.');
    return { actor, roster, people: roster.value.people };
  }
  function listPerson_(people, id, actor) {
    const p = people.find((x) => x.id === key_(id));
    if (!p || !canOpenTimesheet_(actor, p)) problem_('forbidden', 'This timesheet is unavailable.');
    return p;
  }
  function settings_() {
    const d = db.get('config/policy');
    if (!d) problem_('setup', 'A maintainer must finish setup.');
    return d;
  }
  function receipt_(actor, request, target, signature) {
    const id = key_(request);
    const prior = db.get('audit/' + id);
    if (
      prior &&
      (prior.value.actor !== actor.id ||
        prior.value.employee !== target ||
        prior.value.signature !== signature)
    )
      problem_('conflict', 'The change identifier is already in use.');
    return prior;
  }
  function audit_(actor, request, target, signature, details) {
    return put_(
      'audit/' + key_(request),
      Object.assign({ actor: actor.id, employee: target, signature, at: ctx.now() }, details),
      null
    );
  }
  function dayResult_(d, withLeave) {
    if (!d) return null;
    const v = d.value;
    return {
      date: v.date,
      fields: withLeave ? v.fields : { ...v.fields, leave: '' },
      minutes: minutes_(v.fields),
      earn: withLeave ? v.earn || 0 : 0,
      updated: v.updated,
      version: v.version,
      assignedCarryDate: withLeave && !!v.sources?.some((source) => source.assignedCarryDate === v.date),
      calendarEvent:
        withLeave && v.calendarEvent
          ? { link: v.calendarEvent.link, leave: v.calendarEvent.leave }
          : null,
      reconstructed: withLeave && !!v.sources && !v.allocationVerified
    };
  }
  function monthTraces_(book, month) {
    return Object.fromEntries(Object.entries(book?.traces || {}).filter(([id]) => id.startsWith(month)));
  }
  function years_(person, settings, bookedYears) {
    return [
      ...new Set([
        fiscal_(today),
        ...(person.years || []),
        ...Object.keys(settings.financialYears || {}).map(Number),
        ...(bookedYears || db.prefix('books', person.id + '~', ['fy']).map((r) => r.value.fy))
      ])
    ].sort((x, y) => y - x);
  }
  function month_(a, actor, people, settings, loaded) {
    const person = listPerson_(people, a.employee, actor),
      first = isoDate_(String(a.month) + '-01');
    const dataset =
      loaded || db.calendarMonth(person.id, a.month, fiscal_(first), false, a.window === true);
    const { entries, years } = dataset,
      withLeave = leaveEligible_(person),
      book = withLeave && dataset.records['books/' + person.id + '~' + fiscal_(first)];
    const traces = monthTraces_(book?.value, a.month),
      overrides = {};
    if (book) {
      if (hr_(actor))
        for (const [day, e] of Object.entries(book.value.events))
          if (day.startsWith(a.month))
            overrides[day] = { usePlan: e.usePlan || null, settlePlan: e.settlePlan || null };
    }
    const labels = {};
    for (const [day, name] of Object.entries(settings.holidays))
      if (day.startsWith(a.month)) labels[day] = name;
    for (const [field, title] of [
      ['birthday', 'Birthday'],
      ['anniversary', 'Anniversary']
    ])
      if (person[field]) {
        const when = first.slice(0, 4) + '-' + person[field].slice(-5);
        if (when.startsWith(a.month)) labels[when] = [labels[when], title].filter(Boolean).join(' · ');
      }
    return {
      entries: entries
        .filter((row) => row.value.date.startsWith(a.month))
        .map((row) => dayResult_(row, withLeave)),
      years: years_(person, settings, years),
      traces,
      overrides,
      labels,
      editable: actor.id === person.id || hr_(actor),
      leaveEligible: withLeave,
      intern: person.role === 'intern',
      types: withLeave ? policyFor_(settings, first).types : {},
      versions: withLeave
        ? settings.versions.map((v) => ({
            from: v.from,
            types: v.types,
            casualFrom: probationEnd_(person, v)
          }))
        : [],
      fiscalYear: fiscal_(first),
      ...(a.window === true
        ? {
            nearby: [-1, 1].map((n) => {
              const month = addMonths_(first, n).slice(0, 7);
              return {
                month,
                data: month_({ employee: person.id, month }, actor, people, settings, dataset)
              };
            })
          }
        : {})
    };
  }
  function saveDay_(a, actor, people) {
    const person = listPerson_(people, a.employee, actor),
      date = isoDate_(a.date),
      request = key_(a.request);
    if (person.id !== actor.id) {
      reqHR_(actor);
      reqReason_(a.reason);
    }
    const fields = Object.keys(a.patch || {}).sort();
    const withLeave = leaveEligible_(person);
    if (fields.includes('leave')) requireLeave_(person);
    if (!fields.length || fields.some((k) => !ENTRY_FIELDS.includes(k)))
      problem_('invalid', 'Select an editable timesheet field.');
    const signature = ctx.hash(
      JSON.stringify([date, fields.map((k) => [k, a.base && a.base[k], a.patch[k]]), a.reason || ''])
    );
    const path = 'entries/' + person.id + '~' + date,
      prior = receipt_(actor, request, person.id, signature);
    const rd = db.get(path);
    if (prior) {
      const result = { entry: dayResult_(rd, withLeave) };
      if (withLeave && fields.some((k) => ['checkIn', 'checkOut', 'leave'].includes(k)))
        result.traces = monthTraces_(
          db.get('books/' + person.id + '~' + fiscal_(date))?.value,
          date.slice(0, 7)
        );
      return result;
    }
    const before = Object.assign({}, EMPTY_DAY, rd && rd.value.fields),
      next = Object.assign({}, before);
    for (const k of fields) {
      if (!a.base || !Object.hasOwn(a.base, k))
        problem_('invalid', 'The original value for this edit is missing.');
      if (before[k] !== a.base[k] && before[k] !== a.patch[k])
        return {
          conflict: true,
          fields: fields.filter((f) => before[f] !== a.base[f] && before[f] !== a.patch[f]),
          entry: dayResult_(rd, withLeave)
        };
      next[k] = a.patch[k];
    }
    const values = normalDay_(next);
    const settings = settings_().value,
      policy = policyFor_(settings, date);
    if (
      values.leave !== before.leave &&
      values.leave.startsWith('casual:') &&
      !casualEligible_(person, policy, date)
    )
      problem_(
        'invalid',
        person.role === 'intern'
          ? 'Casual Leave is unavailable during an internship.'
          : 'Casual Leave is available from ' + indiaDate_(probationEnd_(person, policy)) + '.'
      );
    if (
      values.leave !== before.leave &&
      values.leave &&
      !Object.hasOwn(policy.types, values.leave.split(':')[0])
    )
      problem_('invalid', 'This leave type is unavailable on that date.');
    const timeChanged = before.checkIn !== values.checkIn || before.checkOut !== values.checkOut;
    const financialChange = withLeave && (timeChanged || before.leave !== values.leave);
    const pinned = rd?.value.earningPolicy;
    const holiday = pinned ? rd.value.holiday : !!settings.holidays[date];
    const entry = Object.assign({}, rd && rd.value, {
      employee: person.id,
      date,
      fields: values,
      earn: rd?.value.earn || 0,
      updated: ctx.now(),
      version: (rd ? rd.value.version : 0) + 1,
      earningPolicy: pinned || (withLeave && minutes_(values) !== null ? policy : null),
      holiday
    });
    if (rd?.value.sources && before.leave !== values.leave) entry.allocationVerified = false;
    const audit = audit_(actor, request, person.id, signature, {
      kind: 'entry',
      date,
      reason: a.reason || '',
      changes: fields.map((k) => ({ field: k, before: before[k], after: values[k] }))
    });
    const writes = [audit];
    let traces;
    // Time-only roles retain earlier records without creating or changing a leave book.
    if (withLeave) {
      const archived = getBooks_(db, person.id),
        books = archived.books,
        fy = fiscal_(date),
        previous = projectLedger_(books, '2200-12-31');
      const bk = books[fy] || (books[fy] = blanksBook_(person.id, fy));
      if (financialChange || !rd) {
        const ev = dayEvent_(values, date, pinned || policy, holiday, bk.events[date]);
        if (ev.earn || ev.leave || ev.verifiedEarn !== undefined) bk.events[date] = ev;
        else delete bk.events[date];
      }
      entry.earn = bk.events[date]?.earn || 0;
      if (financialChange || !archived.original[fy])
        writes.push(...bookWrites_(ctx, person, settings, archived, previous, request, date, true));
      if (financialChange) {
        audit.value.ledgerChanges = traceChanges_(previous, books);
        traces = monthTraces_(bk, date.slice(0, 7));
      }
    }
    writes.unshift(put_(path, entry, rd));
    db.commit(writes);
    const result = { entry: dayResult_({ value: entry }, withLeave) };
    if (traces) result.traces = traces;
    return result;
  }
  function finance_(a, actor, people) {
    reqHR_(actor);
    const person = requireLeave_(listPerson_(people, a.employee, actor)),
      date = isoDate_(a.date),
      request = key_(a.request);
    reqReason_(a.reason);
    if (person.role === 'intern' && a.kind === 'adjustment' && a.bank === 'casual')
      problem_('invalid', 'Casual Leave is unavailable during an internship.');
    const signature = ctx.hash(JSON.stringify([a.kind, date, a.bank, a.units, a.plan, a.reason]));
    if (receipt_(actor, request, person.id, signature)) return { ok: true };
    const archive = getBooks_(db, person.id),
      books = archive.books,
      fy = fiscal_(date),
      s = settings_().value;
    const previous = projectLedger_(books, '2200-12-31'),
      b = books[fy] || (books[fy] = blanksBook_(person.id, fy));
    const entryWrites = [];
    if (a.kind === 'earning') {
      const path = 'entries/' + person.id + '~' + date,
        entry = db.get(path);
      if (!entry) problem_('invalid', 'Choose a date with a recorded entry.');
      const ev =
        b.events[date] ||
        dayEvent_(
          entry.value.fields,
          date,
          entry.value.earningPolicy || policyFor_(s, date),
          entry.value.holiday
        );
      ev.earn = integer_(a.units, 0, 2, 'earned half-days');
      ev.verifiedEarn = ev.earn;
      b.events[date] = ev;
      entryWrites.push(
        put_(
          path,
          { ...entry.value, earn: ev.earn, version: entry.value.version + 1, updated: ctx.now() },
          entry
        )
      );
    } else if (a.kind === 'adjustment') {
      if (!BANKS.includes(a.bank) || !a.units)
        problem_('invalid', 'Choose a balance and a nonzero adjustment in half-days.');
      b.adjustments[request] = {
        date,
        bank: a.bank,
        units: integer_(a.units, -720, 720, 'half-days'),
        expiry: policyFor_(s, date).expiryDays,
        reason: a.reason
      };
    } else if (['usePlan', 'settlePlan'].includes(a.kind)) {
      const ev = b.events[date];
      if (!ev || (a.kind === 'usePlan' ? !ev.leave.startsWith('comp:') : !ev.earn))
        problem_('invalid', 'Choose an applicable comp-off earning or booking.');
      if (a.plan === null) delete ev[a.kind];
      else {
        if (!Array.isArray(a.plan) || a.plan.length > 370) problem_('invalid', 'Choose an allocation.');
        const seen = new Set(),
          plan = a.plan.map((row) => {
            const id = key_(row.id);
            if (seen.has(id)) problem_('invalid', 'Choose each source once.');
            seen.add(id);
            return { id, units: integer_(row.units, 1, 720, 'half-days') };
          });
        ev[a.kind] = plan;
        const t = projectLedger_(books, date).traces[date],
          applied = t && (a.kind === 'usePlan' ? t.allocations : t.settlements);
        if (!applied || !equalObjects_(plan, applied))
          problem_('invalid', 'The selected amounts are unavailable on that date.');
      }
    } else problem_('invalid', 'Unknown correction.');
    if (a.kind === 'usePlan') {
      const path = 'entries/' + person.id + '~' + date,
        entry = db.get(path);
      if (entry?.value.sources)
        entryWrites.push(
          put_(
            path,
            {
              ...entry.value,
              allocationVerified: a.plan !== null,
              updated: ctx.now(),
              version: entry.value.version + 1
            },
            entry
          )
        );
    }
    const writes = bookWrites_(ctx, person, s, archive, previous, request, date, true);
    db.commit([
      ...entryWrites,
      ...writes,
      audit_(actor, request, person.id, signature, {
        kind: a.kind,
        date,
        reason: a.reason,
        bank: a.bank || '',
        units: a.units || 0,
        plan: a.plan || null,
        ledgerChanges: traceChanges_(previous, books)
      })
    ]);
    return { ok: true };
  }
  function editPerson_(a, actor, roster) {
    reqHR_(actor);
    const input = a.person || {},
      all = cloned_(roster.value.people);
    const id = input.id ? key_(input.id) : key_(a.request),
      old = all.find((x) => x.id === id);
    const request = key_(a.request),
      sig = ctx.hash(JSON.stringify(input));
    if (receipt_(actor, request, id, sig)) return { ok: true, id };
    if (old && old.revision !== a.base)
      problem_('conflict', 'HR updated this person. Refresh the roster.');
    const email = email_(input.email),
      role = input.role ?? old?.role ?? 'staff',
      name = cleanText_(input.name || '', 100, 'Name').trim();
    if (
      !name ||
      !fieldEmail_(email) ||
      email.split('@')[1] !== ctx.domain ||
      all.some((p) => p.id !== id && p.email === email)
    )
      problem_('invalid', 'Enter a name and a unique Rubaroo Workspace email.');
    if (
      !['owner', 'hr', 'staff', 'intern', 'volunteer', 'consultant'].includes(role) ||
      (actor.role !== 'owner' && role !== old?.role && (hr_({ role }) || (old && hr_(old))))
    )
      problem_('forbidden', 'Only a system owner can assign administrative roles.');
    if (old?.role === 'owner' && actor.role !== 'owner')
      problem_('forbidden', 'Only an owner can change an owner account.');
    if (input.hasTimesheet !== undefined && typeof input.hasTimesheet !== 'boolean')
      problem_('invalid', 'Choose whether the account has an employee timesheet.');
    if (
      input.employmentType !== undefined &&
      !['active', 'probation', 'inactive'].includes(input.employmentType)
    )
      problem_('invalid', 'Choose a valid employee type.');
    const active =
      typeof input.active === 'boolean' && input.active !== old?.active
        ? input.active
        : input.employmentType
          ? input.employmentType !== 'inactive'
          : input.active !== false;
    const person = {
      id,
      email,
      role,
      hasTimesheet: input.hasTimesheet ?? old?.hasTimesheet ?? true,
      name,
      active,
      joined: isoDate_(input.joined),
      position: cleanText_(input.position || '', 100, 'Position'),
      supervisor: cleanText_(input.supervisor || '', 250, 'Supervisors'),
      supervisorName: cleanText_(input.supervisorName || '', 100, 'Supervisor'),
      mentor: cleanText_(input.mentor || '', 100, 'Mentor'),
      birthday: input.birthday ? isoDate_(input.birthday) : '',
      anniversary: input.anniversary ? isoDate_(input.anniversary) : '',
      ended: !active ? isoDate_(input.ended || old?.ended || today) : '',
      revision: (old?.revision || 0) + 1
    };
    const rule = policyFor_(settings_().value, today);
    if (old?.probationEnd) person.probationEnd = old.probationEnd;
    if (!ownTimesheetOnly_(person) && input.employmentType === 'probation') {
      person.probationEnd = input.probationEnd
        ? isoDate_(input.probationEnd)
        : probationEnd_(person, rule);
      if (person.probationEnd <= today || person.probationEnd < person.joined)
        problem_('invalid', 'Choose the first day after probation, later than today.');
    } else if (
      !ownTimesheetOnly_(person) &&
      input.employmentType === 'active' &&
      today < probationEnd_(person, rule)
    ) {
      person.probationEnd = today < person.joined ? person.joined : today;
    }
    if (person.ended && person.ended < person.joined)
      problem_('invalid', 'The leaving date precedes the joining date.');
    for (const s of person.supervisor.split(',').map(email_).filter(Boolean))
      if (!fieldEmail_(s)) problem_('invalid', 'Enter valid supervisor email addresses.');
    if (old) all[all.indexOf(old)] = person;
    else all.push(person);
    if (!all.some((p) => p.active && p.role === 'owner'))
      problem_('invalid', 'Keep at least one active owner.');
    const writes = [
      put_('config/roster', { people: all }, roster),
      audit_(actor, request, id, sig, {
        kind: 'roster',
        date: today,
        reason: a.reason || '',
        before: old || null,
        after: person
      })
    ];
    if (
      (!old || !old.active || old.hasTimesheet === false) &&
      person.active &&
      person.hasTimesheet &&
      !db.get('mail/welcome~' + id)
    ) {
      const settings = mailSettings_(db);
      if (settings.welcome.enabled) {
        const notice = emailNotice_(ctx, 'welcome', person, today, null);
        if (welcomeTime_(person, settings.welcome) > ctx.now()) notice.state = 'scheduled';
        writes.push(put_('mail/welcome~' + id, notice, null));
      }
    }
    db.commit(writes);
    return { ok: true, id };
  }
  function savePolicy_(a, actor) {
    reqHR_(actor);
    reqReason_(a.reason);
    const original = settings_(),
      p = cloned_(original.value),
      request = key_(a.request),
      sig = ctx.hash(JSON.stringify([a.version, a.holidays, a.instructions, a.reason, a.base]));
    if (receipt_(actor, request, 'org', sig)) return { ok: true };
    if ((p.revision || 0) !== a.base)
      problem_('conflict', 'HR updated the rules. Refresh before applying this change.');
    if (a.version) {
      const v = a.version,
        from = isoDate_(v.from),
        copy = { from, types: {} };
      for (const [key, min, max] of [
        ['halfMinutes', 1, 1439],
        ['fullMinutes', 1, 1439],
        ['residentialMinutes', 1, 1439],
        ['expiryDays', 1, 730],
        ['probationMonths', 0, 24],
        ['careAnnual', 0, 365],
        ['casualAnnual', 0, 365]
      ])
        copy[key] = integer_(v[key], min, max, key);
      if (copy.halfMinutes > copy.fullMinutes)
        problem_('invalid', 'The full-day threshold must be at least the half-day threshold.');
      for (const [key, value] of Object.entries(v.types || {})) {
        if (!/^[a-z][a-z0-9_-]{0,31}$/.test(key) || ['constructor', 'prototype'].includes(key))
          problem_('invalid', 'Use a simple leave code.');
        const name = cleanText_(value, 70, 'Leave name').trim();
        if (!name) problem_('invalid', 'Enter a leave name.');
        copy.types[key] = name;
      }
      if (!BANKS.every((k) => Object.hasOwn(copy.types, k)))
        problem_('invalid', 'Keep the three existing leave balances.');
      if (from < today)
        problem_(
          'invalid',
          'Use today or a future date for a new rule. Correct past records individually.'
        );
      p.versions = p.versions
        .filter((x) => x.from !== from)
        .concat(copy)
        .sort((x, y) => x.from.localeCompare(y.from));
    }
    if (a.holidays) {
      const next = {};
      for (const [date, l] of Object.entries(a.holidays)) {
        isoDate_(date);
        next[date] = cleanText_(l, 100, 'Holiday');
      }
      p.holidays = next;
    }
    if (a.instructions !== undefined) p.instructions = cleanText_(a.instructions, 8000, 'Instructions');
    p.revision = (p.revision || 0) + 1;
    db.commit([
      put_('config/policy', p, original),
      audit_(actor, request, 'org', sig, {
        kind: 'policy',
        date: today,
        reason: a.reason,
        before: original.value,
        after: p
      })
    ]);
    return { ok: true };
  }
  function saveFinancialYear_(a, actor, original) {
    reqHR_(actor);
    const year = integer_(a.year, fiscal_(today), fiscal_(today) + 1, 'financial year');
    const request = key_(a.request),
      target = 'fy-' + year;
    if (!Array.isArray(a.holidays) || a.holidays.length > 366)
      problem_('invalid', 'Check the holiday list.');
    const dates = {};
    for (const item of a.holidays) {
      const date = isoDate_(item.date),
        name = cleanText_(item.name, 100, 'Holiday').trim();
      if (fiscal_(date) !== year) problem_('invalid', 'Choose a date within this financial year.');
      if (!name || Object.hasOwn(dates, date))
        problem_('invalid', 'Give each holiday a name and a unique date.');
      dates[date] = name;
    }
    const sig = ctx.hash(JSON.stringify([year, dates, a.base]));
    if (receipt_(actor, request, target, sig)) return { ok: true };
    if (a.base !== (original.value.revision || 0))
      problem_('conflict', 'Settings changed. Reopen HR before applying your calendar.');
    const p = cloned_(original.value);
    const before = Object.fromEntries(Object.entries(p.holidays).filter(([d]) => fiscal_(d) === year));
    for (const d of Object.keys(before)) delete p.holidays[d];
    Object.assign(p.holidays, dates);
    if (!p.financialYears) p.financialYears = {};
    p.financialYears[year] = {
      ...(p.financialYears[year] || { createdAt: ctx.now(), createdBy: actor.id }),
      state: 'confirmed',
      confirmedAt: ctx.now(),
      confirmedBy: actor.id
    };
    p.revision = (p.revision || 0) + 1;
    db.commit([
      put_('config/policy', p, original),
      audit_(actor, request, target, sig, {
        kind: 'financial year',
        date: today,
        reason: 'Updated FY ' + year + ' holidays',
        before,
        after: dates
      })
    ]);
    return { ok: true };
  }
  return function call(method, a) {
    a = a || {};
    const identity = email_(ctx.email);
    if (!fieldEmail_(identity) || identity.split('@')[1] !== ctx.domain)
      problem_('forbidden', 'Sign in with an active Rubaroo Workspace account.');
    // Only prefetch the signed-in user's own calendar. Authorise arbitrary IDs first.
    const opening =
      method === 'bootstrap' &&
      a.calendar &&
      !['dashboard', 'team', 'admin', 'instructions'].includes(a.view);
    const hint = (opening || method === 'month') && ctx.calendarHint?.get();
    const firstEmployee = hint && (!a.employee || a.employee === hint) ? key_(hint) : '';
    const firstMonth = method === 'month' ? a.month : (a.date || today).slice(0, 7);
    const loaded = firstEmployee
      ? db.calendarMonth(
          firstEmployee,
          firstMonth,
          fiscal_(isoDate_(firstMonth + '-01')),
          true,
          a.window === true
        )
      : null;
    const initial = loaded ? loaded.records : db.many(['config/roster', 'config/policy']);
    const { actor, roster, people } = access_(initial['config/roster']);
    const org = initial['config/policy'];
    if (!org) problem_('setup', 'A maintainer must finish setup.');
    let s = org.value;
    if (a.expectedActor && a.expectedActor !== actor.id)
      problem_(
        'forbidden',
        'Your Google account changed. Reopen the timesheet to continue with this account.'
      );
    if (method === 'bootstrap') {
      ctx.calendarHint?.set(actor.hasTimesheet === false ? '' : actor.id);
      s = ensureFinancialYear_(ctx, org);
      const target = people.find((p) => p.id === a.employee && canOpenTimesheet_(actor, p)) || actor;
      const withCalendar = opening && target.hasTimesheet !== false;
      const month = (withCalendar && a.date ? isoDate_(a.date) : today).slice(0, 7);
      return {
        actor: {
          ...peoplePublic_(actor),
          role: actor.role,
          email: actor.email,
          ownOnly: ownTimesheetOnly_(actor),
          dashboard: dashboardAccess_(actor)
        },
        today,
        serverNow: ctx.now(),
        years: [
          ...new Set([
            fiscal_(today),
            ...Object.keys(s.financialYears || {}).map(Number),
            ...people.filter((p) => canOpenTimesheet_(actor, p)).flatMap((p) => p.years || [])
          ])
        ],
        generation: ctx.generation || '',
        appUrl: ctx.url,
        people: people
          .filter((p) => p.hasTimesheet !== false && (p.active || hr_(actor)))
          .map((p) => ({ ...peoplePublic_(p, ctx.domain), canOpen: canOpenTimesheet_(actor, p) })),
        instructions: s.instructions,
        rules: policyFor_(s, today),
        yearReminder: hr_(actor) ? yearReminder_(s, today) : null,
        ...(withCalendar
          ? {
              calendar: {
                employee: target.id,
                month,
                data: month_(
                  { employee: target.id, month, window: a.window === true },
                  actor,
                  people,
                  s,
                  target.id === firstEmployee && month === firstMonth ? loaded : null
                )
              }
            }
          : {}),
        domain: ctx.domain
      };
    }
    if (method === 'calendarIdentity') return { email: actor.email };
    if (method === 'meetings') return personalMeetings_(ctx, actor, a);
    if (method === 'leaveCalendarEvent')
      return hrCalendarEvent_(
        ctx,
        actor,
        requireLeave_(listPerson_(people, a.employee, actor)),
        a.date,
        s,
        a.remove === true
      );
    if (method === 'setLeaveCalendar') {
      reqHR_(actor);
      const calendar = cleanText_(a.calendar || '', 250, 'HR calendar ID').trim();
      if (!fieldEmail_(calendar))
        problem_('invalid', 'Enter the Google Calendar ID from Integrate calendar.');
      if ((s.leaveCalendar || HR_LEAVE_CALENDAR_) !== a.base)
        problem_('conflict', 'HR changed this calendar. Reopen settings.');
      db.commit([put_('config/policy', { ...s, leaveCalendar: calendar }, org)]);
      return { calendar };
    }
    if (method === 'month') return month_(a, actor, people, s, loaded);
    if (method === 'exportTimesheet') {
      const p = listPerson_(people, a.employee, actor);
      const year = integer_(a.year, 1900, 2199, 'financial year');
      const start = year + '-04-01',
        end = year + 1 + '-03-31';
      const withLeave = leaveEligible_(p);
      const book = withLeave ? db.get('books/' + p.id + '~' + year)?.value : null;
      const days = db.range('entries', p.id + '~' + start, p.id + '~' + end, ['date', 'fields', 'earn']);
      const rows = Object.fromEntries(
        days.map(({ value: d }) => {
          const f = d.fields,
            [type, amount] = (withLeave ? f.leave || '' : '').split(':');
          const leave = type
            ? (policyFor_(s, d.date).types[type] || type) + (amount === '1' ? ' (half day)' : '')
            : '';
          const event = book?.events?.[d.date];
          return [
            d.date,
            {
              checkIn: f.checkIn,
              checkOut: f.checkOut,
              activities: f.activities,
              reflection: f.reflection,
              leave,
              earned: withLeave ? (event?.earn ?? d.earn ?? 0) / 2 : 0,
              used: type === 'comp' ? Number(amount) / 2 : 0
            }
          ];
        })
      );
      const report = {
        name: p.name,
        leaveEligible: withLeave,
        year,
        rows,
        holidays: Object.fromEntries(
          Object.entries(s.holidays).filter(([date]) => date >= start && date <= end)
        )
      };
      if (a.format === 'sheets') {
        const key = ctx.hash(
          JSON.stringify([ctx.generation || '', actor.email, p.id, year, key_(a.request)])
        );
        return createTimesheetSheet_(ctx, actor.email, report, key);
      }
      if (a.format === 'pdf') {
        const html = exportPdf_(report);
        const pdf = ctx.pdf
          ? ctx.pdf(html)
          : Utilities.base64Encode(
              Utilities.newBlob(html, 'text/html', 'timesheet.html').getAs('application/pdf').getBytes()
            );
        return { name: p.name, pdf };
      }
      return report;
    }
    if (method === 'saveDay') return saveDay_(a, actor, people);
    if (method === 'dashboard') {
      if (!dashboardAccess_(actor)) problem_('forbidden', 'This dashboard is unavailable.');
      const asOf = isoDate_(a.date || today);
      const staff = people.filter((p) => p.active && leaveEligible_(p) && canOpenTimesheet_(actor, p));
      const books = new Map(staff.map((p) => [p.id, {}]));
      for (const { value } of db.balanceBooks(staff.map((p) => p.id))) {
        books.get(value.employee)[value.fy] = value;
      }
      return staff.map((p) => ({ person: peoplePublic_(p), ...balance_(p, s, books.get(p.id), asOf) }));
    }
    if (method === 'years') {
      const p = listPerson_(people, a.employee, actor);
      return years_(p, s);
    }
    if (method === 'finance') return finance_(a, actor, people);
    if (
      [
        'backups',
        'backupFiles',
        'restoreBegin',
        'restoreUpload',
        'restoreFinish',
        'restoreStatus'
      ].includes(method)
    ) {
      reqHR_(actor);
      if (method === 'backups') return listBackups_(ctx, a);
      if (method === 'backupFiles') return backupFiles_(ctx, a);
      if (method === 'restoreBegin') return beginUpload_(ctx, actor, a.manifest);
      if (method === 'restoreUpload') return restoreLock_(() => uploadParts_(ctx, a));
      if (method === 'restoreFinish') return finishUpload_(ctx, actor, a);
      return restoreInfo_(db.get('system/restore'), ctx);
    }
    if (method === 'ledger') {
      const p = requireLeave_(listPerson_(people, a.employee, actor));
      const asOf = isoDate_(a.date || today);
      return projectLedger_(getBooks_(db, p.id).books, asOf);
    }
    if (method === 'admin') {
      reqHR_(actor);
      return {
        people: people.map((p) => ({
          ...p,
          leaveEligible: leaveEligible_(p),
          employmentType: employmentType_(p, policyFor_(s, today), today),
          casualFrom: probationEnd_(p, policyFor_(s, today))
        })),
        settings: s,
        yearReminder: yearReminder_(s, today),
        emailSettings: mailSettings_(db),
        mail: db.recent('mail', 'created', 31).map(mailHistoryRow_),
        leaveCalendar: s.leaveCalendar || HR_LEAVE_CALENDAR_,
        backup: (db.get('ops/backup') || {}).value || null,
        backupUrl: ctx.backupFolder
          ? 'https://drive.google.com/drive/folders/' + encodeURIComponent(ctx.backupFolder)
          : ''
      };
    }
    if (['sendEmail', 'emailSettings', 'emailHistory'].includes(method))
      return emailAction_(ctx, method, a, actor, people, s);
    if (method === 'person') return editPerson_(a, actor, roster);
    if (method === 'sourceWorkbooks') {
      reqHR_(actor);
      return db
        .recent('imports', 'completed', 30)
        .filter((r) => r.value.done && r.value.archive)
        .map((r) => ({ batch: r.path.split('/')[1], completed: r.value.completed, ...r.value.archive }));
    }
    if (method === 'sourcePage') {
      reqHR_(actor);
      return sourceArchivePage_(db, a);
    }
    if (method === 'financialYear') return saveFinancialYear_(a, actor, org);
    if (method === 'policy') return savePolicy_(a, actor);
    if (method === 'history') {
      reqHR_(actor);
      return db
        .recent('audit', 'at', 150)
        .map((x) => x.value)
        .filter((x) => !a.employee || x.employee === a.employee);
    }
    if (method === 'retryMail') {
      reqHR_(actor);
      const path = 'mail/' + String(a.id);
      if (!/^mail\/[\w~-]{1,180}$/.test(path)) problem_('invalid', 'Invalid notice.');
      const m = db.get(path);
      if (!m || !['failed', 'uncertain'].includes(m.value.state))
        problem_('invalid', 'This notice is not awaiting review.');
      if (m.value.state === 'uncertain' && a.checked !== true)
        problem_('invalid', 'Check sent mail before retrying an unconfirmed delivery.');
      db.commit([put_(path, { ...m.value, state: 'pending' }, m)]);
      return { ok: true };
    }
    problem_('invalid', 'Unknown action.');
  };
}
