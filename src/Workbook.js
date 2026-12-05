'use strict';

// The workbook is assembled in the browser so an export never needs a temporary Drive file.
function timesheetWorkbook_(data, zip) {
  const xml = (value) =>
    String(value ?? '')
      .replace(/_x([0-9a-f]{4})_/gi, '_x005F_x$1_')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const textCell = (cell, v, s = 0) =>
    `<c r="${cell}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  const numeric = (cell, v, s = 0) => `<c r="${cell}" s="${s}"><v>${v}</v></c>`;
  const clock = (s) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5)) : null);
  const columns = [
    'Date',
    'Day',
    'Check-in',
    'Check-out',
    'Total hours',
    'Activity description',
    'Leave',
    'Comp-off earned (days)',
    'Comp-off used (days)',
    'Reflections',
    'Holiday'
  ];
  const rows = [
    `<row r="1" ht="32" customHeight="1">${textCell('A1', data.name + ' · Timesheet', 1)}</row>`,
    `<row r="2">${textCell('A2', '1 April ' + data.year + ' to 31 March ' + (data.year + 1) + ' · India Standard Time', 0)}</row>`,
    `<row r="3" ht="28" customHeight="1">${columns.map((s, i) => textCell(String.fromCharCode(65 + i) + '3', s, 2)).join('')}</row>`
  ];
  let totalMinutes = 0,
    earned = 0,
    used = 0;
  const start = Date.UTC(data.year, 3, 1),
    end = Date.UTC(data.year + 1, 3, 1),
    dayMs = 86400000;
  const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'UTC' });
  for (let day = start; day < end; day += dayMs) {
    const n = rows.length + 1,
      d = new Date(day),
      date = d.toISOString().slice(0, 10),
      entry = data.rows[date] || {};
    const checkIn = clock(entry.checkIn),
      checkOut = clock(entry.checkOut);
    const elapsed =
      checkIn !== null && checkOut !== null && checkOut > checkIn ? checkOut - checkIn : null;
    let cells = numeric('A' + n, day / dayMs + 25569, 3) + textCell('B' + n, weekday.format(d));
    if (checkIn !== null) cells += numeric('C' + n, checkIn / 1440, 4);
    if (checkOut !== null) cells += numeric('D' + n, checkOut / 1440, 4);
    if (elapsed !== null) {
      cells += numeric('E' + n, elapsed / 1440, 5);
      totalMinutes += elapsed;
    }
    if (entry.activities) cells += textCell('F' + n, entry.activities);
    if (entry.leave) cells += textCell('G' + n, entry.leave);
    if (entry.earned) {
      cells += numeric('H' + n, entry.earned);
      earned += entry.earned;
    }
    if (entry.used) {
      cells += numeric('I' + n, entry.used);
      used += entry.used;
    }
    if (entry.reflection) cells += textCell('J' + n, entry.reflection);
    if (data.holidays[date]) cells += textCell('K' + n, data.holidays[date]);
    rows.push(`<row r="${n}">${cells}</row>`);
  }
  const last = rows.length,
    total = last + 1;
  const sum = (col, value, s) =>
    `<c r="${col}${total}" s="${s}"><f>SUM(${col}4:${col}${last})</f><v>${value}</v></c>`;
  rows.push(
    `<row r="${total}">${textCell('A' + total, 'Total', 2)}${sum('E', totalMinutes / 1440, 5)}${sum('H', earned, 0)}${sum('I', used, 0)}</row>`
  );
  const widths = [17, 15, 13, 13, 14, 52, 23, 19, 19, 40, 25]
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');
  const styles = `<styleSheet xmlns="${main}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/><numFmt numFmtId="165" formatCode="h:mm AM/PM"/><numFmt numFmtId="166" formatCode="[h]:mm"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FF254C42"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF285549"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" fontId="2" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>${[164, 165, 166].map((format) => `<xf xfId="0" numFmtId="${format}" applyNumberFormat="1"/>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const sheet = `<worksheet xmlns="${main}"><dimension ref="A1:K${total}"/><sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="3" topLeftCell="C4" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${rows.join('')}</sheetData><autoFilter ref="A3:K${last}"/><mergeCells count="2"><mergeCell ref="A1:K1"/><mergeCell ref="A2:K2"/></mergeCells></worksheet>`;
  const content = `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const files = {
    '[Content_Types].xml': content,
    '_rels/.rels': `<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Timesheet" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles,
    'xl/worksheets/sheet1.xml': sheet
  };
  return zip.zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, body]) => [
        name,
        zip.strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body)
      ])
    ),
    { level: 5 }
  );
}
