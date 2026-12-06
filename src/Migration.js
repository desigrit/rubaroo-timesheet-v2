'use strict';

function legacyDate_(v) {
  if (typeof v === 'number' && v > 0)
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * DAY_MS).toISOString().slice(0, 10);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return isoDate_(v);
  return '';
}
function legacyClock_(v) {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v === 'number') {
    const n = Math.round((v % 1) * 1440) % 1440;
    return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
  }
  const clock = readClock_(String(v));
  if (clock !== null && clock !== '') return clock;
  const m = String(v)
    .trim()
    .match(/^(\d{1,2}):(\d\d)(?::\d\d)?$/);
  if (!m) throw Error('Unreadable historical time.');
  return m[1].padStart(2, '0') + ':' + m[2];
}
function legacyLeave_(v) {
  if (!v) return '';
  const label = String(v).trim().toLowerCase(),
    base = label.replace(/\s*[-–]\s*half\s*day$/, '');
  const bank = {
    'casual leave': 'casual',
    'care leave': 'care',
    'sick leave': 'care',
    'comp off': 'comp',
    'comp-off': 'comp'
  }[base];
  if (!bank) throw Error('Unrecognised leave type.');
  return bank + ':' + (label === base ? 2 : 1);
}
function carryDate_(value, anchor) {
  if (!anchor || !value) return '';
  const boundary = fiscal_(anchor) + '-04-01';
  const earliest = fiscal_(anchor) - 1 + '-04-01';
  let date = legacyDate_(value);
  if (!date && typeof value === 'string') {
    const match =
      /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]+)(?:[\s-]+(\d{4}))?(?:\s+(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday))?$/i.exec(
        value.trim()
      );
    if (!match) return '';
    const months = [
      'january',
      'february',
      'march',
      'april',
      'may',
      'june',
      'july',
      'august',
      'september',
      'october',
      'november',
      'december'
    ];
    const name = match[2].toLowerCase();
    const month = months.findIndex((m) => m === name || m.slice(0, 3) === name) + 1;
    if (!month) return '';
    const year = Number(match[3] || fiscal_(anchor) - (month >= 4 ? 1 : 0));
    const instant = new Date(Date.UTC(year, month - 1, Number(match[1])));
    if (
      instant.getUTCMonth() !== month - 1 ||
      (match[4] &&
        instant.toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' }).toLowerCase() !==
          match[4].toLowerCase())
    )
      return '';
    date = instant.toISOString().slice(0, 10);
  }
  return date >= earliest && date < boundary ? date : '';
}
function legacyGrid_(rows, source, tab, originalRows = [], year) {
  const days = {},
    issues = [];
  const statusColumn = /status|consumed/i.test(String(rows[0]?.[8] || ''));
  const firstDated = rows.findIndex((r, i) => i > 0 && legacyDate_(r[0]));
  const anchor = firstDated < 0 ? '' : legacyDate_(rows[firstDated][0]);
  rows.forEach((r, index) => {
    if (
      index === 0 ||
      (!r[2] &&
        !r[3] &&
        !r[5] &&
        !r[6] &&
        !Number(r[7]) &&
        !Number(r[8]) &&
        !r[9] &&
        r[2] !== 0 &&
        r[3] !== 0)
    )
      return;
    const ref = { file: source, tab, row: index + 1 };
    try {
      const written = legacyDate_(r[0]);
      const date = written || (!r[0] && index < firstDated ? carryDate_(r[9], anchor) : '');
      if (!date) throw Error('Confirm the original date.');
      if (year !== undefined && fiscal_(date) !== year) return;
      if (!written) ref.dateColumn = 'J';
      const leave = legacyLeave_(r[6]),
        fields = normalDay_({
          checkIn: legacyClock_(r[2]),
          checkOut: legacyClock_(r[3]),
          activities: String(r[5] || ''),
          leave,
          reflection: String(originalRows[index]?.[9]?.d ?? r[9] ?? '')
        });
      let earned = Number(r[7] || 0) * 2;
      const earningCell = originalRows[index]?.[7];
      if (earningCell?.error) {
        const formula = String(earningCell.formula || '')
          .replace(/\s/g, '')
          .toUpperCase();
        const expected = '=IF(TEXT(E' + (index + 1) + ',"HH:MM")="23:59",0.5,"")';
        const minutes = minutes_(fields);
        if (formula !== expected || minutes === null)
          throw Error('Review the historical earning formula.');
        earned = minutes === 1439 ? 1 : 0;
        ref.recalculatedFromTimes = true;
      }
      const booked = leave.startsWith('comp:') ? Number(leave.slice(-1)) : 0,
        used = statusColumn ? booked : Number(r[8] || 0) * 2;
      if (
        ![0, 1, 2].includes(earned) ||
        (statusColumn && r[8] && !/^(expired|consumed|available|unused)$/i.test(String(r[8]).trim())) ||
        used !== booked
      )
        throw Error('Reconcile the recorded comp-off amounts.');
      const record = { date, fields, earned, sources: [ref] };
      if (days[date] && (!equalObjects_(days[date].fields, fields) || days[date].earned !== earned))
        throw Error('Conflicting records share this date.');
      if (days[date]) days[date].sources.push(ref);
      else days[date] = record;
    } catch (e) {
      issues.push({ reason: e.message, ref, raw: r });
    }
  });
  return { days, issues };
}
function readLegacySheet_(id, year) {
  const workbook = readWorkbookValues_(id);
  const tabs = new Map(workbook.tabs.map((tab) => [tab.title, tab]));
  function values(name) {
    const tab = tabs.get(name);
    if (!tab) throw Error('The source workbook is missing the ' + name + ' tab.');
    return tab.rows.map((row) => row.map((cell) => cell?.v ?? ''));
  }
  const staff = values('Employees'),
    holidays = values('Holidays List'),
    dashboard = values('Dashboard');
  const people = [],
    issues = [];
  for (const r of staff.slice(1).filter((r) => r[0])) {
    const name = String(r[0]).trim(),
      email = email_(r[2]),
      joined = legacyDate_(r[9]);
    if (!fieldEmail_(email) || !joined || !tabs.has(name)) {
      issues.push({
        reason: 'Confirm roster identity, joining date or timesheet tab.',
        raw: r,
        source: id
      });
      continue;
    }
    const raw = values(name),
      details = legacyGrid_(raw, id, name, tabs.get(name).rows, year);
    const match = dashboard.find((row) => String(row[0] || '').trim() === name);
    people.push({
      email,
      name,
      joined,
      active: ['active', 'probation'].includes(String(r[1]).trim().toLowerCase()),
      position: String(r[3] || ''),
      supervisorName: String(r[4] || ''),
      supervisor: String(r[5] || ''),
      mentor: String(r[6] || ''),
      birthday: legacyDate_(r[7]),
      anniversary: legacyDate_(r[8]),
      days: details.days,
      issues: details.issues,
      sourceBalance: match
        ? { casual: match[2], care: match[6], compEarned: match[9], compUsed: match[10] }
        : null
    });
  }
  return {
    workbook,
    people,
    issues,
    holidays: Object.fromEntries(
      holidays
        .slice(1)
        .map((r) => [legacyDate_(r[0]), String(r[1] || '')])
        .filter((r) => r[0] && r[1] && (year === undefined || fiscal_(r[0]) === year))
    )
  };
}
function reviewTimesheetHistory() {
  const ctx = ownerContext_(),
    props = PropertiesService.getScriptProperties(),
    files = (props.getProperty('LEGACY_SHEET_IDS') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  if (!files.length) throw Error('List the source workbook IDs, oldest first, in LEGACY_SHEET_IDS.');
  const merged = {},
    holidays = {},
    issues = [],
    workbooks = [];
  for (const id of files) {
    const source = readLegacySheet_(id);
    workbooks.push(source.workbook);
    Object.assign(holidays, source.holidays);
    issues.push(...source.issues);
    for (const p of source.people) {
      if (!merged[p.email]) {
        merged[p.email] = p;
        continue;
      }
      const prev = merged[p.email],
        days = prev.days,
        notes = prev.issues.concat(p.issues);
      for (const [date, rec] of Object.entries(p.days)) {
        if (!days[date]) days[date] = rec;
        else if (equalObjects_(days[date].fields, rec.fields) && days[date].earned === rec.earned)
          days[date].sources.push(...rec.sources);
        else
          notes.push({
            reason: 'Reconcile overlapping annual workbooks.',
            date,
            earlier: days[date],
            later: rec
          });
      }
      merged[p.email] = { ...p, days, issues: notes };
    }
  }
  const review = {
    schema: 2,
    approved: false,
    sources: files,
    workbooks,
    created: ctx.now(),
    holidays,
    issues,
    people: Object.values(merged)
  };
  const f = DriveApp.getFolderById(ctx.backupFolder).createFile(
    Utilities.newBlob(
      JSON.stringify(review),
      'application/json',
      'Timesheet migration review ' + ctx.today() + '.json'
    )
  );
  props.setProperty('LEGACY_STAGED_FILE_ID', f.getId());
  console.info('Review file ID: ' + f.getId());
}
function importReviewedTimesheetHistory() {
  importLegacySnapshot_(ownerContext_(), false);
}
function historicalDayState_(doc, event) {
  return { entry: doc?.token ?? null, event: event || null };
}
function stageHistoricalFinancialYear(sourceId, year) {
  const ctx = ownerContext_(),
    props = PropertiesService.getScriptProperties();
  sourceId = sourceId || props.getProperty('HISTORY_SOURCE_ID');
  year = Number(year || props.getProperty('HISTORY_FINANCIAL_YEAR'));
  if (
    !/^[\w-]{20,}$/.test(sourceId || '') ||
    !Number.isInteger(year) ||
    year < 2000 ||
    year >= fiscal_(ctx.today())
  )
    throw Error('Choose a source workbook and a completed financial year.');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw Error('A migration or backup is running.');
  try {
    const previous = props.getProperty('HISTORY_STAGED_FILE_ID');
    if (previous) {
      const staged = DriveApp.getFileById(previous).getBlob().getDataAsString(),
        last = JSON.parse(staged);
      if (last.year === year && last.sources.includes(sourceId)) {
        console.info('Using the previously staged financial year. ' + JSON.stringify(last.counts));
        return last.counts;
      }
      if (!ctx.db.get('imports/' + ctx.hash(staged))?.value.done)
        throw Error('Finish the previously staged financial year first.');
    }
    const source = readLegacySheet_(sourceId, year);
    const issues = [...source.issues, ...source.people.flatMap((p) => p.issues)];
    if (issues.length)
      throw Error(
        'Review ' +
          issues.length +
          ' source rows before importing. ' +
          issues[0].reason +
          ' ' +
          (issues[0].ref?.tab || '') +
          ' ' +
          (issues[0].ref?.row || '')
      );
    const roster = ctx.db.get('config/roster').value.people,
      policy = ctx.db.get('config/policy').value;
    const counts = {
      people: source.people.length,
      entries: 0,
      newEntries: 0,
      overlaps: 0,
      retained: 0,
      historicalProfiles: 0,
      recalculatedEarnings: 0
    };
    const retain = [];
    const identities = new Set();
    for (const person of source.people) {
      if (
        identities.has(person.email) ||
        !fieldEmail_(person.email) ||
        person.email.split('@')[1] !== ctx.domain
      )
        throw Error('Review a historical Workspace identity before staging.');
      identities.add(person.email);
      const current = roster.find((p) => p.email === person.email);
      if (!current) counts.historicalProfiles++;
      const docs = current
        ? ctx.db.range(
            'entries',
            current.id + '~' + year + '-04-01',
            current.id + '~' + (year + 1) + '-03-31'
          )
        : [];
      const events = current ? ctx.db.get('books/' + current.id + '~' + year)?.value.events || {} : {};
      const byDate = new Map(docs.map((row) => [row.value.date, row]));
      for (const rec of Object.values(person.days)) {
        counts.entries++;
        if (rec.sources.some((ref) => ref.recalculatedFromTimes)) counts.recalculatedEarnings++;
        const doc = byDate.get(rec.date),
          prior = doc?.value,
          event = events[rec.date];
        rec.before = historicalDayState_(doc, event);
        if (prior) {
          counts.overlaps++;
          const imported = prior.sources?.length && prior.version === 1 && !prior.allocationVerified;
          if (imported) {
            const combined = { ...rec.fields };
            for (const [key, value] of Object.entries(prior.fields)) {
              if (!value) continue;
              const other = combined[key];
              if (
                ['activities', 'reflection'].includes(key) &&
                other &&
                !value.includes(other) &&
                !other.includes(value)
              )
                combined[key] = other + '\n' + value;
              else
                combined[key] =
                  other && ['activities', 'reflection'].includes(key) && other.includes(value)
                    ? other
                    : value;
            }
            rec.fields = normalDay_(combined);
            rec.earned = Math.max(rec.earned, prior.earn || 0);
          } else {
            rec.fields = normalDay_(prior.fields);
            rec.earned = prior.earn || 0;
          }
        } else counts.newEntries++;
        if (
          event?.verifiedEarn !== undefined &&
          (!prior?.sources?.length ||
            prior.version > 1 ||
            prior.allocationVerified ||
            event.verifiedEarn !== prior.earn)
        )
          rec.earned = event.verifiedEarn;
      }
      for (const doc of docs)
        if (!person.days[doc.value.date]) {
          retain.push({ path: doc.path, entry: doc.token, earn: doc.value.earn || 0 });
          counts.retained++;
        }
    }
    const holidays = Object.fromEntries(
      Object.entries(source.holidays).map(([date, label]) => [date, policy.holidays[date] || label])
    );
    const review = {
      schema: 2,
      year,
      sources: [sourceId],
      created: ctx.now(),
      people: source.people,
      holidays,
      issues: [],
      retain,
      counts,
      workbooks: [source.workbook]
    };
    const file = DriveApp.getFolderById(ctx.backupFolder).createFile(
      Utilities.newBlob(
        JSON.stringify(review),
        'application/json',
        'Timesheet FY ' + year + '-' + (year + 1) + ' migration.json'
      )
    );
    props.setProperty('HISTORY_STAGED_FILE_ID', file.getId());
    console.info('Staged historical financial year. ' + JSON.stringify(counts));
    return counts;
  } finally {
    lock.releaseLock();
  }
}
function importHistoricalFinancialYear() {
  importLegacySnapshot_(ownerContext_(), true, true);
}
function transferTimesheetHistory() {
  importLegacySnapshot_(ownerContext_(), true);
}
function importLegacySnapshot_(ctx, fromSource, annual = false) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw Error('A migration or backup is running.');
  try {
    const props = PropertiesService.getScriptProperties(),
      id = props.getProperty(
        annual
          ? 'HISTORY_STAGED_FILE_ID'
          : fromSource
            ? 'LEGACY_STAGED_FILE_ID'
            : 'LEGACY_REVIEW_FILE_ID'
      );
    if (!id)
      throw Error(
        fromSource
          ? 'Run reviewTimesheetHistory to stage the original values first.'
          : 'Set LEGACY_REVIEW_FILE_ID to the HR-reviewed JSON file.'
      );
    const raw = DriveApp.getFileById(id).getBlob().getDataAsString(),
      review = JSON.parse(raw);
    if (fromSource && (review.schema !== 2 || !review.workbooks?.length))
      throw Error('A complete source snapshot is required.');
    if (annual && !Number.isInteger(review.year))
      throw Error('Stage the historical financial year first.');
    if (!fromSource && (![1, 2].includes(review.schema) || review.approved !== true))
      throw Error('HR must confirm the dated entries, allowances and remaining balances before import.');
    const batch = ctx.hash(raw),
      path = 'imports/' + batch;
    let state = ctx.db.get(path);
    if (state?.value.done) return;
    if (!state) {
      const policy = ctx.db.get('config/policy'),
        p = cloned_(policy.value);
      p.holidays = annual
        ? { ...review.holidays, ...p.holidays }
        : { ...p.holidays, ...review.holidays };
      if (annual && !p.financialYears?.[review.year]) {
        p.financialYears = {
          ...p.financialYears,
          [review.year]: { state: 'confirmed', createdAt: ctx.now(), createdBy: 'history' }
        };
      }
      p.revision = (p.revision || 0) + 1;
      ctx.db.commit([
        put_(path, { index: 0, offset: 0, review: id, done: false, created: ctx.now() }, null),
        put_('config/policy', p, policy)
      ]);
      state = ctx.db.get(path);
    }
    const start = Date.now();
    state = saveLegacyArchive_(ctx, review, batch, state, start);
    if (review.workbooks && !state.value.archive) {
      console.info('Run the same transfer again to continue archiving the source values.');
      return;
    }
    while (state.value.index < review.people.length && Date.now() - start < 185000) {
      const { index, offset } = state.value,
        source = review.people[index],
        roster = ctx.db.get('config/roster'),
        people = cloned_(roster.value.people);
      const email = email_(source.email);
      if (!fieldEmail_(email) || email.split('@')[1] !== ctx.domain)
        throw Error('Resolve the reviewed Workspace account for ' + source.name + '.');
      let person = people.find((p) => p.email === email),
        newPerson = !person;
      if (!person) {
        const { days, issues, sourceBalance, ...info } = source;
        person = {
          ...info,
          ...(annual ? { active: false, hasTimesheet: true } : {}),
          email,
          joined: isoDate_(source.joined),
          id: 'legacy-' + ctx.hash(email).slice(0, 24),
          role: 'staff',
          revision: 1
        };
        people.push(person);
      }
      const archive = getBooks_(ctx.db, person.id),
        previous = projectLedger_(archive.books, '2200-12-31'),
        settings = ctx.db.get('config/policy').value;
      const dates = Object.keys(source.days).sort(),
        slice = dates.slice(offset, offset + 80);
      const originals = ctx.db.many(slice.map((d) => 'entries/' + person.id + '~' + d)),
        writes = [];
      if (newPerson) writes.push(put_('config/roster', { people }, roster));
      for (const d of slice) {
        isoDate_(d);
        const rec = source.days[d],
          fields = normalDay_(rec.fields),
          doc = 'entries/' + person.id + '~' + d,
          existing = originals[doc],
          earned = integer_(rec.earned, 0, 2, 'historical comp-off');
        const fy = fiscal_(d),
          b = archive.books[fy] || (archive.books[fy] = blanksBook_(person.id, fy));
        if (
          annual &&
          (fy !== review.year || !equalObjects_(rec.before, historicalDayState_(existing, b.events[d])))
        )
          throw Error(
            'The existing record changed after staging on ' +
              d +
              '. Review the new version before continuing.'
          );
        if (
          !annual &&
          existing &&
          (!equalObjects_(existing.value.fields, fields) || existing.value.earn !== earned)
        )
          throw Error('Review the existing day ' + d + ' before importing an overlapping record.');
        const policy = existing?.value.earningPolicy || policyFor_(settings, d),
          ev = dayEvent_(fields, d, policy, !!settings.holidays[d], b.events[d]);
        ev.verifiedEarn = earned;
        ev.earn = earned;
        if (earned || fields.leave || b.events[d]) b.events[d] = ev;
        const refs = [
          ...new Map(
            [...(existing?.value.sources || []), ...(rec.sources || [])].map((v) => [
              JSON.stringify(v),
              v
            ])
          ).values()
        ];
        writes.push(
          put_(
            doc,
            {
              ...(existing?.value || {}),
              employee: person.id,
              date: d,
              fields,
              earn: earned,
              earningPolicy: existing?.value.earningPolicy || policy,
              holiday: existing?.value.holiday ?? !!settings.holidays[d],
              sources: refs,
              allocationEvidence:
                'Reconstructed from dated entries unless HR has verified specific links.',
              version: (existing?.value.version || 0) + 1,
              updated: ctx.now()
            },
            existing
          )
        );
      }
      writes.push(
        ...bookWrites_(ctx, person, settings, archive, previous, 'import-' + batch, '', false)
      );
      const last = offset + slice.length >= dates.length;
      const next = {
        ...state.value,
        index: last ? index + 1 : index,
        offset: last ? 0 : offset + slice.length
      };
      if (last && source.issues?.length) next.reviewRequired = true;
      writes.push(put_(path, next, state));
      ctx.db.commit(writes);
      state = ctx.db.get(path);
    }
    if (state.value.index >= review.people.length)
      ctx.db.commit([put_(path, { ...state.value, done: true, completed: ctx.now() }, state)]);
    else console.info('Run the same transfer again to continue from the committed batch.');
  } finally {
    lock.releaseLock();
  }
}
