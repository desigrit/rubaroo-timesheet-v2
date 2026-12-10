'use strict';
function exportPdf_(report) {
  const esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const start = report.year + '-04-01',
    end = report.year + 1 + '-03-31';
  const months = [];
  const withLeave = report.leaveEligible !== false;
  for (let first = start; first <= end; first = addMonths_(first, 1)) {
    let rows = '';
    for (let day = first; day < addMonths_(first, 1); day = addDays_(day, 1)) {
      const d = report.rows[day] || {},
        mins = minutes_(d);
      const note = [d.activities, d.reflection && 'Reflections: ' + d.reflection]
        .filter(Boolean)
        .join('\n');
      rows +=
        '<tr><td>' +
        esc(indiaDate_(day, { weekday: 'short', day: 'numeric' })) +
        '</td><td>' +
        esc(displayClock_(d.checkIn) || '') +
        '</td><td>' +
        esc(displayClock_(d.checkOut) || '') +
        '</td><td>' +
        (mins === null ? '' : Math.floor(mins / 60) + ':' + String(mins % 60).padStart(2, '0')) +
        '</td><td>' +
        esc([report.holidays[day], withLeave && d.leave].filter(Boolean).join('\n')) +
        (withLeave ? '</td><td>' + esc(d.earned || '') + '</td><td>' + esc(d.used || '') : '') +
        '</td><td>' +
        esc(note) +
        '</td></tr>';
    }
    months.push(
      '<section><h2>' +
        esc(indiaDate_(first, { month: 'long', year: 'numeric' })) +
        '</h2><table><thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th>Hours</th>' +
        (withLeave
          ? '<th>Holiday / leave</th><th>Comp-off earned</th><th>Comp-off used</th>'
          : '<th>Holiday</th>') +
        '<th>Activities and reflections</th></tr></thead><tbody>' +
        rows +
        '</tbody></table></section>'
    );
  }
  return (
    '<!doctype html><html lang="en-IN"><meta charset="utf-8"><style>@page{size:A4 landscape;margin:12mm}body{font:10pt Arial,sans-serif;color:#183b40}h1{font-size:18pt}h2{font-size:14pt}section+section{page-break-before:always}table{border-collapse:collapse;width:100%;font-size:8pt}thead{display:table-header-group}td,th{text-align:left;vertical-align:top;padding:4px;border-bottom:1px solid #bdceca;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#e4efed}td:last-child{width:32%}</style><h1>' +
    esc(report.name) +
    ' · Timesheet</h1><p>Financial year ' +
    report.year +
    '–' +
    String(report.year + 1).slice(-2) +
    ' · India Standard Time</p>' +
    months.join('') +
    '</html>'
  );
}
