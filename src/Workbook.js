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
  const values = timesheetRows_(data);
  const lastColumn = String.fromCharCode(64 + values.columns.length);
  const rows = [
    `<row r="1" ht="32" customHeight="1">${textCell('A1', data.name + ' · Timesheet', 1)}</row>`,
    `<row r="2">${textCell('A2', '1 April ' + data.year + ' to 31 March ' + (data.year + 1) + ' · India Standard Time', 0)}</row>`,
    `<row r="3" ht="28" customHeight="1">${values.columns.map((s, i) => textCell(String.fromCharCode(65 + i) + '3', s, 2)).join('')}</row>`
  ];
  for (const day of values.days) {
    const n = rows.length + 1;
    const cells = day.map((value, column) => {
      if (value === null) return '';
      const address = String.fromCharCode(65 + column) + n;
      return typeof value === 'string'
        ? textCell(address, value)
        : numeric(address, value, [3, 0, 4, 4, 5][column] || 0);
    });
    rows.push('<row r="' + n + '">' + cells.join('') + '</row>');
  }
  const last = rows.length,
    total = last + 1;
  const sum = (col, value, s) =>
    `<c r="${col}${total}" s="${s}"><f>SUM(${col}4:${col}${last})</f><v>${value}</v></c>`;
  rows.push(
    `<row r="${total}">${textCell('A' + total, 'Total', 2)}${sum('E', values.hours, 5)}${data.leaveEligible === false ? '' : sum('H', values.earned, 0) + sum('I', values.used, 0)}</row>`
  );
  const sizes = [17, 15, 13, 13, 14, 52, 23, 19, 19, 40, 25];
  if (data.leaveEligible === false) sizes.splice(6, 3);
  const widths = sizes
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');
  const styles = `<styleSheet xmlns="${main}"><numFmts count="3"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/><numFmt numFmtId="165" formatCode="h:mm AM/PM"/><numFmt numFmtId="166" formatCode="[h]:mm"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FF254C42"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF285549"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="6"><xf xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" fontId="2" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>${[164, 165, 166].map((format) => `<xf xfId="0" numFmtId="${format}" applyNumberFormat="1"/>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const sheet = `<worksheet xmlns="${main}"><dimension ref="A1:${lastColumn}${total}"/><sheetViews><sheetView workbookViewId="0"><pane xSplit="2" ySplit="3" topLeftCell="C4" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData>${rows.join('')}</sheetData><autoFilter ref="A3:${lastColumn}${last}"/><mergeCells count="2"><mergeCell ref="A1:${lastColumn}1"/><mergeCell ref="A2:${lastColumn}2"/></mergeCells></worksheet>`;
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
