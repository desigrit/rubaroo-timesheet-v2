'use strict';

const NATIVE_SHEET_ = 'application/vnd.google-apps.spreadsheet';
const EXPORT_DRIVE_ = 'https://www.googleapis.com/drive/v3/files';
const EXPORT_SHEETS_ = 'https://sheets.googleapis.com/v4/spreadsheets/';

function nativeSheetRequests_(report, sheetId) {
  const { days, columns } = timesheetRows_(report);
  const lastDay = days.length + 1,
    rowCount = lastDay + 1,
    columnCount = columns.length;
  const range = (r1, r2, c1, c2) => ({
    sheetId,
    startRowIndex: r1,
    endRowIndex: r2,
    startColumnIndex: c1,
    endColumnIndex: c2
  });
  const row = (values) => ({
    values: values.map((value) =>
      value === null
        ? {}
        : {
            userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value }
          }
    )
  });
  const totals = row(['Total', ...Array(columnCount - 1).fill(null)]);
  const sums = [[4, 'E']];
  if (report.leaveEligible !== false) sums.push([7, 'H'], [8, 'I']);
  for (const [i, letter] of sums) {
    totals.values[i] = {
      userEnteredValue: { formulaValue: '=SUM(' + letter + '2:' + letter + lastDay + ')' }
    };
  }
  const format = (area, userEnteredFormat) => ({
    repeatCell: {
      range: area,
      cell: { userEnteredFormat },
      fields: Object.keys(userEnteredFormat)
        .map((k) => 'userEnteredFormat.' + k)
        .join(',')
    }
  });
  const widths = [118, 110, 94, 94, 105, 350, 180, 135, 135, 250, 195];
  if (report.leaveEligible === false) widths.splice(6, 3);
  return [
    {
      updateSpreadsheetProperties: {
        // Sheets accepts UK English for these Indian English date and time patterns.
        properties: { locale: 'en_GB', timeZone: 'Asia/Kolkata' },
        fields: 'locale,timeZone'
      }
    },
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          title: 'Timesheet',
          gridProperties: {
            rowCount,
            columnCount,
            frozenRowCount: 1,
            frozenColumnCount: 2
          }
        },
        fields:
          'title,gridProperties.rowCount,gridProperties.columnCount,gridProperties.frozenRowCount,gridProperties.frozenColumnCount'
      }
    },
    {
      updateCells: {
        start: { sheetId, rowIndex: 0, columnIndex: 0 },
        rows: [row(columns), ...days.map(row), totals],
        fields: 'userEnteredValue'
      }
    },
    format(range(0, rowCount, 0, columnCount), { wrapStrategy: 'WRAP', verticalAlignment: 'MIDDLE' }),
    format(range(0, 1, 0, columnCount), {
      backgroundColor: { red: 0.12, green: 0.32, blue: 0.3 },
      textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } }
    }),
    format(range(lastDay, rowCount, 0, columnCount), {
      backgroundColor: { red: 0.86, green: 0.94, blue: 0.9 },
      textFormat: { bold: true }
    }),
    format(range(1, lastDay, 0, 1), { numberFormat: { type: 'DATE', pattern: 'dd mmm yyyy' } }),
    format(range(1, lastDay, 2, 4), { numberFormat: { type: 'TIME', pattern: 'h:mm AM/PM' } }),
    format(range(1, rowCount, 4, 5), { numberFormat: { type: 'TIME', pattern: '[h]:mm' } }),
    ...widths.map((pixelSize, i) => ({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
        properties: { pixelSize },
        fields: 'pixelSize'
      }
    })),
    { setBasicFilter: { filter: { range: range(0, lastDay, 0, columnCount) } } },
    {
      autoResizeDimensions: {
        dimensions: { sheetId, dimension: 'ROWS', startIndex: 0, endIndex: rowCount }
      }
    }
  ];
}

function exportGoogleJson_(url, method, body) {
  const response = UrlFetchApp.fetch(url, {
    method,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    ...(body ? { contentType: 'application/json', payload: JSON.stringify(body) } : {}),
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    let info;
    try {
      info = JSON.parse(response.getContentText()).error;
    } catch {}
    const reason = info?.errors?.[0]?.reason || info?.status || '';
    console.error('Google Sheets export', method, status, reason);
    if (status === 429 || /quota|rateLimit/i.test(reason))
      problem_('export', 'Google Drive is handling too many requests. Try again in a few minutes.');
    if (status === 403 && url.includes('/permissions'))
      problem_(
        'export',
        'The sheet was created, but Google Drive could not share it with your account. Ask HR to check Drive sharing, then try again.'
      );
    if (status === 401 || status === 403)
      problem_(
        'export',
        'Google denied access to create this sheet. Ask HR to check the timesheet’s Drive and Sheets permissions.'
      );
    problem_('export', 'Google could not finish the sheet. Choose New Google Sheet again to retry.');
  }
  return JSON.parse(response.getContentText() || '{}');
}

function sheetExportDrive_() {
  const call = exportGoogleJson_,
    cache = CacheService.getScriptCache();
  return {
    lock: () => LockService.getUserLock(),
    find(key) {
      const recent = cache.get('sheet-export-' + key);
      if (recent) return JSON.parse(recent);
      const query =
        "trashed = false and appProperties has { key='timesheetExport' and value='" + key + "' }";
      return call(
        EXPORT_DRIVE_ + '?fields=files(id,appProperties)&spaces=drive&q=' + encodeURIComponent(query),
        'get'
      ).files?.[0];
    },
    create(key, title) {
      const file = call(
        EXPORT_DRIVE_ + '?ignoreDefaultVisibility=true&fields=id,appProperties',
        'post',
        {
          name: title,
          mimeType: NATIVE_SHEET_,
          appProperties: { timesheetExport: key }
        }
      );
      cache.put('sheet-export-' + key, JSON.stringify(file), 21600);
      return file;
    },
    fill(id, report, key) {
      const url = EXPORT_SHEETS_ + id;
      const tab = call(url + '?fields=sheets(properties(sheetId))', 'get').sheets[0].properties.sheetId;
      call(url + ':batchUpdate', 'post', { requests: nativeSheetRequests_(report, tab) });
      call(EXPORT_DRIVE_ + '/' + id + '?fields=id', 'patch', {
        appProperties: { timesheetExport: key, prepared: 'yes' }
      });
      cache.put(
        'sheet-export-' + key,
        JSON.stringify({ id, appProperties: { prepared: 'yes' } }),
        21600
      );
    },
    share(id, email) {
      const url = EXPORT_DRIVE_ + '/' + id + '/permissions';
      const permissions =
        call(url + '?fields=permissions(type,emailAddress,role)', 'get').permissions || [];
      if (
        !permissions.some(
          (p) =>
            p.type === 'user' && email_(p.emailAddress) === email && ['owner', 'writer'].includes(p.role)
        )
      ) {
        call(url + '?sendNotificationEmail=false&fields=id', 'post', {
          type: 'user',
          role: 'writer',
          emailAddress: email
        });
      }
    }
  };
}

function createTimesheetSheet_(ctx, email, report, key) {
  const drive = ctx.sheetExport || sheetExportDrive_(),
    lock = drive.lock();
  if (!lock.tryLock(12000)) problem_('busy', 'Another export is in progress. Try again in a moment.');
  try {
    // A retry after a lost response or interrupted share resumes the same private file.
    const file =
      drive.find(key) ||
      drive.create(
        key,
        report.name + ' · Timesheet FY ' + report.year + '-' + String(report.year + 1).slice(-2)
      );
    if (file.appProperties?.prepared !== 'yes') drive.fill(file.id, report, key);
    if (email !== ctx.owner) drive.share(file.id, email);
    return {
      url:
        'https://docs.google.com/spreadsheets/d/' +
        file.id +
        '/edit?authuser=' +
        encodeURIComponent(email)
    };
  } finally {
    lock.releaseLock();
  }
}

// Run from the Apps Script editor to check a real, isolated export in this Workspace.
function verifyTimesheetSheetExport() {
  const ctx = ownerContext_(),
    drive = sheetExportDrive_(),
    key = ctx.hash(Utilities.getUuid());
  const report = {
    name: 'Rubaroo export check',
    year: 2023,
    holidays: { '2024-02-29': 'Leap day' },
    rows: { '2023-04-01': { checkIn: '09:30', checkOut: '17:00', activities: '=1+1', earned: 0.5 } }
  };
  try {
    const { url } = createTimesheetSheet_(ctx, ctx.owner, report, key);
    const id = url.split('/d/')[1].split('/')[0],
      book = EXPORT_SHEETS_ + id;
    const meta = exportGoogleJson_(
      book + '?fields=properties(locale,timeZone),sheets(properties(gridProperties))',
      'get'
    );
    const values = exportGoogleJson_(
      book +
        '/values:batchGet?ranges=Timesheet!C2:H2&ranges=Timesheet!H368&valueRenderOption=UNFORMATTED_VALUE',
      'get'
    ).valueRanges;
    const permissions = exportGoogleJson_(
      EXPORT_DRIVE_ + '/' + id + '/permissions?fields=permissions(type,emailAddress,role)',
      'get'
    ).permissions;
    const first = values[0].values[0];
    const display = exportGoogleJson_(
      book + '/values/Timesheet!A2:E2?valueRenderOption=FORMATTED_VALUE',
      'get'
    ).values[0];
    if (
      !['Asia/Kolkata', 'Asia/Calcutta'].includes(meta.properties.timeZone) ||
      meta.properties.locale !== 'en_GB' ||
      display.join('|').toLowerCase() !== '01 apr 2023|saturday|9:30 am|5:00 pm|7:30' ||
      meta.sheets[0].properties.gridProperties.rowCount !== 368 ||
      Math.abs(first[0] - 9.5 / 24) > 0.000001 ||
      Math.abs(first[2] - 7.5 / 24) > 0.000001 ||
      first[3] !== '=1+1' ||
      values[1].values[0][0] !== 0.5 ||
      permissions.length !== 1 ||
      email_(permissions[0].emailAddress) !== ctx.owner ||
      permissions[0].role !== 'owner'
    ) {
      throw Error('The isolated sheet did not match its source data or expected access.');
    }
    console.log(
      'Verified native Google Sheet, FY rows, India time, literal text, totals and private access.'
    );
  } finally {
    const file = drive.find(key);
    if (file)
      exportGoogleJson_(EXPORT_DRIVE_ + '/' + file.id + '?fields=id', 'patch', { trashed: true });
  }
}
