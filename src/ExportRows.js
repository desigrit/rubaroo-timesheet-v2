'use strict';

const TIMESHEET_COLUMNS_ = [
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

// Excel and Google Sheets use the same date serial and fractional-day time values.
function timesheetRows_(report) {
  const dayMs = 86400000,
    end = Date.UTC(report.year + 1, 3, 1),
    weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'UTC' });
  const minutes = (value) => (value ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)) : null);
  const days = [];
  let minutesWorked = 0,
    earned = 0,
    used = 0;
  for (let day = Date.UTC(report.year, 3, 1); day < end; day += dayMs) {
    const date = new Date(day),
      iso = date.toISOString().slice(0, 10),
      entry = report.rows[iso] || {},
      start = minutes(entry.checkIn),
      finish = minutes(entry.checkOut);
    const elapsed = start !== null && finish !== null && finish > start ? finish - start : null;
    days.push([
      day / dayMs + 25569,
      weekday.format(date),
      start === null ? null : start / 1440,
      finish === null ? null : finish / 1440,
      elapsed === null ? null : elapsed / 1440,
      entry.activities || null,
      ...(report.leaveEligible === false
        ? []
        : [entry.leave || null, entry.earned || null, entry.used || null]),
      entry.reflection || null,
      report.holidays[iso] || null
    ]);
    minutesWorked += elapsed || 0;
    earned += entry.earned || 0;
    used += entry.used || 0;
  }
  const columns = TIMESHEET_COLUMNS_.slice();
  if (report.leaveEligible === false) columns.splice(6, 3);
  return { columns, days, hours: minutesWorked / 1440, earned, used };
}
