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
    'comp off': 'comp',
    'comp-off': 'comp'
  }[base];
  if (!bank) throw Error('Unrecognised leave type.');
  return bank + ':' + (label === base ? 2 : 1);
}
function legacyGrid_(rows, source, tab) {
  const days = {},
    issues = [];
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
      const date = legacyDate_(r[0]);
      if (!date) throw Error('Confirm the original date.');
      const leave = legacyLeave_(r[6]),
        fields = normalDay_({
          checkIn: legacyClock_(r[2]),
          checkOut: legacyClock_(r[3]),
          activities: String(r[5] || ''),
          leave,
          reflection: String(r[9] || '')
        });
      const earned = Number(r[7] || 0) * 2,
        used = Number(r[8] || 0) * 2;
      if (
        ![0, 1, 2].includes(earned) ||
        !Number.isFinite(used) ||
        used !== (leave.startsWith('comp:') ? Number(leave.slice(-1)) : 0)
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
function readLegacySheet_(id) {
  const api = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(id);
  function read(path) {
    const r = UrlFetchApp.fetch(api + path, {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (r.getResponseCode() !== 200) throw Error('Cannot read a listed source workbook.');
    return JSON.parse(r.getContentText());
  }
  const meta = read('?fields=sheets.properties(title,sheetId),properties(timeZone)');
  function values(ranges) {
    const q = ranges.map((x) => 'ranges=' + encodeURIComponent(x)).join('&');
    return read(
      '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&' + q
    ).valueRanges.map((x) => x.values || []);
  }
  const titles = new Set(meta.sheets.map((s) => s.properties.title)),
    [staff, holidays, dashboard] = values(["'Employees'!A:J", "'Holidays List'!A:B", "'Dashboard'!A:K"]);
  const people = [],
    issues = [];
  for (const r of staff.slice(1).filter((r) => r[0])) {
    const name = String(r[0]).trim(),
      email = email_(r[2]),
      joined = legacyDate_(r[9]);
    if (!fieldEmail_(email) || !joined || !titles.has(name)) {
      issues.push({
        reason: 'Confirm roster identity, joining date or timesheet tab.',
        raw: r,
        source: id
      });
      continue;
    }
    const raw = values(["'" + name.replace(/'/g, "''") + "'!A:J"])[0],
      details = legacyGrid_(raw, id, name);
    const match = dashboard.find((row) => String(row[0] || '').trim() === name);
    people.push({
      email,
      name,
      joined,
      active: String(r[1]).trim().toLowerCase() === 'active',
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
    people,
    issues,
    holidays: Object.fromEntries(
      holidays
        .slice(1)
        .map((r) => [legacyDate_(r[0]), String(r[1] || '')])
        .filter((r) => r[0] && r[1])
    )
  };
}
function ownerMigration_() {
  const ctx = runtime_();
  if (email_(Session.getActiveUser().getEmail()) !== ctx.owner)
    throw Error('Run migration as the Rubaroo owner.');
  return ctx;
}
function reviewLegacy_() {
  const ctx = ownerMigration_(),
    props = PropertiesService.getScriptProperties(),
    files = (props.getProperty('LEGACY_SHEET_IDS') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  if (!files.length) throw Error('List the source workbook IDs, oldest first, in LEGACY_SHEET_IDS.');
  const merged = {},
    holidays = {},
    issues = [];
  for (const id of files) {
    const source = readLegacySheet_(id);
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
    schema: 1,
    approved: false,
    sources: files,
    created: ctx.now(),
    holidays,
    issues,
    people: Object.values(merged)
  };
  const f = DriveApp.getFolderById(ctx.backupFolder).createFile(
    'Timesheet migration review ' + ctx.today() + '.json',
    JSON.stringify(review, null, 2),
    MimeType.PLAIN_TEXT
  );
  console.info('Review file ID: ' + f.getId());
}
function applyLegacyPart_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw Error('A migration or backup is running.');
  try {
    const ctx = ownerMigration_(),
      props = PropertiesService.getScriptProperties(),
      id = props.getProperty('LEGACY_REVIEW_FILE_ID');
    if (!id) throw Error('Set LEGACY_REVIEW_FILE_ID to the HR-reviewed JSON file.');
    const raw = DriveApp.getFileById(id).getBlob().getDataAsString(),
      review = JSON.parse(raw);
    if (review.schema !== 1 || review.approved !== true)
      throw Error('HR must confirm the dated entries, allowances and remaining balances before import.');
    const batch = ctx.hash(raw),
      path = 'imports/' + batch;
    let state = ctx.db.get(path);
    if (state?.value.done) return;
    if (!state) {
      const policy = ctx.db.get('config/policy'),
        p = cloned_(policy.value);
      p.holidays = { ...p.holidays, ...review.holidays };
      p.revision = (p.revision || 0) + 1;
      ctx.db.commit([
        put_(path, { index: 0, offset: 0, review: id, done: false, created: ctx.now() }, null),
        put_('config/policy', p, policy)
      ]);
      state = ctx.db.get(path);
    }
    const start = Date.now();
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
        if (
          existing &&
          (!equalObjects_(existing.value.fields, fields) || existing.value.earn !== earned)
        )
          throw Error('Review the existing day ' + d + ' before importing an overlapping record.');
        const fy = fiscal_(d),
          b = archive.books[fy] || (archive.books[fy] = blanksBook_(person.id, fy)),
          policy = policyFor_(settings, d),
          ev = dayEvent_(fields, d, policy, !!settings.holidays[d], b.events[d]);
        ev.verifiedEarn = earned;
        ev.earn = earned;
        if (earned || fields.leave) b.events[d] = ev;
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
    else console.info('Run applyLegacyPart_ again to continue from the committed batch.');
  } finally {
    lock.releaseLock();
  }
}
