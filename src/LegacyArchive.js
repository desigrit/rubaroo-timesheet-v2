'use strict';

// Read evaluated values, their original display, formulas and notes in one Sheets response.
function readWorkbookValues_(id) {
  const fields =
    'properties(title,timeZone),sheets(properties(title,sheetId,hidden),data(rowData(values(effectiveValue,formattedValue,userEnteredValue,note))))';
  const response = UrlFetchApp.fetch(
    'https://sheets.googleapis.com/v4/spreadsheets/' +
      encodeURIComponent(id) +
      '?includeGridData=true&fields=' +
      encodeURIComponent(fields),
    {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    }
  );
  if (response.getResponseCode() !== 200)
    throw Error('Cannot read a listed source workbook (HTTP ' + response.getResponseCode() + ').');
  const book = JSON.parse(response.getContentText());
  return {
    id,
    title: book.properties.title,
    timeZone: book.properties.timeZone,
    tabs: book.sheets.map((sheet) => {
      const rows = (sheet.data?.[0]?.rowData || []).map((row) => {
        const cells = (row.values || []).map((cell) => {
          const v = cell.effectiveValue,
            typed = cell.userEnteredValue;
          if (!v && !typed && !cell.formattedValue && !cell.note) return null;
          const value =
            v?.numberValue ??
            v?.boolValue ??
            v?.stringValue ??
            typed?.numberValue ??
            typed?.boolValue ??
            typed?.stringValue ??
            cell.formattedValue ??
            null;
          const result = { v: value };
          if (cell.formattedValue !== undefined && cell.formattedValue !== String(value ?? ''))
            result.d = cell.formattedValue;
          if (typed?.formulaValue) result.formula = typed.formulaValue;
          if (cell.note) result.note = cell.note;
          if (v?.errorValue) result.error = v.errorValue;
          return result;
        });
        while (cells.length && cells.at(-1) === null) cells.pop();
        return cells;
      });
      while (rows.length && !rows.at(-1).length) rows.pop();
      return {
        title: sheet.properties.title,
        gid: sheet.properties.sheetId,
        hidden: !!sheet.properties.hidden,
        rows
      };
    })
  };
}
function legacyArchivePlan_(ctx, review, batch) {
  const pages = [],
    tabs = [],
    issues = [];
  let valueCount = 0,
    cellCount = 0;
  for (const book of review.workbooks)
    for (const tab of book.tabs) {
      const index = tabs.length;
      let offset = 0,
        cells = 0,
        values = 0,
        columns = 0,
        page = 0;
      while (offset < tab.rows.length) {
        const start = offset,
          rows = [];
        let chars = 0;
        while (offset < tab.rows.length && rows.length < 40) {
          const row = tab.rows[offset],
            size = JSON.stringify(row).length;
          if (rows.length && chars + size > 40000) break;
          rows.push(row);
          chars += size;
          offset++;
          columns = Math.max(columns, row.length);
          for (const c of row)
            if (c) {
              cells++;
              if (c.v !== null && c.v !== '') values++;
            }
        }
        const data = JSON.stringify(rows);
        pages.push({
          path: 'legacyValues/' + batch + '~' + index + '~' + page++,
          value: { start: start + 1, data, sha: ctx.hash(data) }
        });
      }
      tabs.push({
        title: tab.title,
        workbook: book.title,
        source: book.id,
        gid: tab.gid,
        hidden: tab.hidden,
        rows: tab.rows.length,
        columns,
        pages: page,
        cells,
        values
      });
      cellCount += cells;
      valueCount += values;
    }
  for (const { name, item } of [
    ...(review.issues || []).map((item) => ({ name: String(item.raw?.[0] || ''), item })),
    ...review.people.flatMap((p) => (p.issues || []).map((item) => ({ name: p.name, item })))
  ])
    issues.push({
      name,
      reason: item.reason,
      source: item.ref?.file || item.source || '',
      tab: item.ref?.tab || '',
      row: item.ref?.row || 0,
      earned: Number(item.raw?.[7]) || 0
    });
  return { pages, index: { tabs, values: valueCount, cells: cellCount, issues } };
}
function saveLegacyArchive_(ctx, review, batch, state, start) {
  if (!review.workbooks || state.value.archive) return state;
  const plan = legacyArchivePlan_(ctx, review, batch);
  let offset = state.value.archiveOffset || 0;
  while (offset < plan.pages.length && Date.now() - start < 180000) {
    const part = plan.pages.slice(offset, offset + 8),
      writes = [];
    const existing = ctx.db.many(part.map((p) => p.path));
    for (const p of part) {
      if (!existing[p.path]) writes.push(put_(p.path, p.value, null));
      else if (!equalObjects_(existing[p.path].value, p.value))
        throw Error('An archived source page differs.');
    }
    offset += part.length;
    const next = { ...state.value, archiveOffset: offset };
    if (offset === plan.pages.length) next.archive = plan.index;
    ctx.db.commit([...writes, put_(state.path, next, state)]);
    state = ctx.db.get(state.path);
  }
  return state;
}
function sourceArchivePage_(db, a) {
  if (!/^[a-f0-9]{64}$/.test(a.batch || '')) problem_('invalid', 'Choose a completed transfer.');
  const state = db.get('imports/' + a.batch)?.value;
  if (!state?.done || !state.archive) problem_('invalid', 'This transfer is unavailable.');
  const tab = integer_(a.tab, 0, state.archive.tabs.length - 1, 'source tab');
  const count = state.archive.tabs[tab].pages;
  if (!count) return { start: 1, rows: [] };
  const page = integer_(a.page, 0, count - 1, 'source page');
  const found = db.get('legacyValues/' + a.batch + '~' + tab + '~' + page);
  if (!found) throw Error('A source page is missing.');
  return { start: found.value.start, rows: JSON.parse(found.value.data) };
}
function verifyTimesheetTransfer() {
  return verifyLegacyTransfer_(ownerContext_(), false);
}
function verifyHistoricalFinancialYear() {
  return verifyLegacyTransfer_(ownerContext_(), true);
}
function verifyLegacyTransfer_(ctx, annual) {
  const id = PropertiesService.getScriptProperties().getProperty(
    annual ? 'HISTORY_STAGED_FILE_ID' : 'LEGACY_STAGED_FILE_ID'
  );
  if (!id) throw Error('Stage a workbook snapshot first.');
  const raw = DriveApp.getFileById(id).getBlob().getDataAsString(),
    review = JSON.parse(raw),
    batch = ctx.hash(raw),
    state = ctx.db.get('imports/' + batch);
  if (!state?.value.done || !state.value.archive)
    throw Error('Finish the staged transfer before verifying it.');
  const plan = legacyArchivePlan_(ctx, review, batch);
  if (!equalObjects_(state.value.archive, plan.index))
    throw Error('The workbook index differs from the source snapshot.');
  for (let i = 0; i < plan.pages.length; i += 8) {
    const part = plan.pages.slice(i, i + 8),
      saved = ctx.db.many(part.map((p) => p.path));
    for (const p of part)
      if (!equalObjects_(p.value, saved[p.path]?.value))
        throw Error('Archived values differ at ' + p.path);
  }
  const roster = ctx.db.get('config/roster').value.people;
  const holidays = ctx.db.get('config/policy').value.holidays;
  for (const [date, label] of Object.entries(review.holidays))
    if (holidays[date] !== label) throw Error('A source holiday differs on ' + date);
  let entries = 0,
    assignedCarryDates = 0;
  for (const p of review.people) {
    const actor = roster.find((x) => x.email === p.email);
    if (!actor || (!annual && actor.active !== p.active))
      throw Error('The source roster status differs for ' + p.name);
    const dates = Object.keys(p.days);
    const ledger = annual ? ctx.db.get('books/' + actor.id + '~' + review.year)?.value.events || {} : {};
    for (let i = 0; i < dates.length; i += 60) {
      const group = dates.slice(i, i + 60),
        paths = group.map((d) => 'entries/' + actor.id + '~' + d),
        saved = ctx.db.many(paths);
      group.forEach((date, index) => {
        const actual = saved[paths[index]]?.value,
          original = p.days[date];
        if (
          !actual ||
          !equalObjects_(actual.fields, original.fields) ||
          actual.earn !== original.earned ||
          (annual &&
            ((ledger[date]?.earn || 0) !== original.earned ||
              (ledger[date]?.leave || '') !== original.fields.leave)) ||
          !original.sources.every((ref) => actual.sources.some((v) => equalObjects_(v, ref)))
        )
          throw Error('A dated entry differs for ' + p.name + ' on ' + date);
        if (original.sources.some((ref) => ref.assignedCarryDate === date)) assignedCarryDates++;
      });
    }
    entries += dates.length;
  }
  if (annual) {
    if (!ctx.db.get('config/policy').value.financialYears?.[review.year])
      throw Error('The historical financial year is missing.');
    const retained = ctx.db.many(review.retain.map((row) => row.path));
    for (const row of review.retain)
      if (retained[row.path]?.token !== row.entry || retained[row.path].value.earn !== row.earn)
        throw Error('Review a pre-existing historical entry before signing off.');
  }
  const summary = {
    ...(annual ? { year: review.year, ...review.counts } : {}),
    people: review.people.length,
    active: review.people.filter((p) => p.active).length,
    entries,
    tabs: plan.index.tabs.length,
    values: plan.index.values,
    cells: plan.index.cells,
    issues: plan.index.issues.length,
    assignedCarryDates,
    holidays: Object.keys(review.holidays).length,
    verified: ctx.now()
  };
  ctx.db.commit([put_(state.path, { ...state.value, verification: summary }, state)]);
  console.info('Verified timesheet transfer ' + JSON.stringify(summary));
  return summary;
}
