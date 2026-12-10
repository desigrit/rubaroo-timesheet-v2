let clockAnchor, rolloverTimer;
const meetingCache = new Map();
function anchorIndiaDay(today, now) {
  const utcNow = Date.parse(now);
  const time = new Date(utcNow + 19800000).toISOString().slice(11, 23);
  clockAnchor = { instant: Date.parse(today + 'T' + time + '+05:30'), client: Date.now() };
  scheduleNewDay();
}
function indiaClock() {
  return clockAnchor.instant + Date.now() - clockAnchor.client;
}
function scheduleNewDay() {
  clearTimeout(rolloverTimer);
  const local = indiaClock() + 19800000;
  rolloverTimer = setTimeout(
    () => {
      rollHome();
      scheduleNewDay();
    },
    86400000 - (local % 86400000) + 30
  );
}
function updateTopYear() {
  const picker = $('#fy');
  if (!S.actor) return;
  const year = fiscal(
    S.page === 'dashboard' ? S.balanceDate || S.today : S.page === 'sheet' ? S.date : S.today
  );
  const years = [...new Set([year, ...S.years, ...S.orgYears])].sort((a, b) => b - a);
  picker.innerHTML = years
    .map((y) => `<option value="${y}"${selected(y, year)}>FY ${y}–${String(y + 1).slice(-2)}</option>`)
    .join('');
  picker.closest('label').hidden = false;
}
function rollHome() {
  if (!clockAnchor || !S.actor) return false;
  const now = ISO(new Date(indiaClock() + 19800000));
  if (now === S.today) return false;
  S.today = now;
  if (S.page === 'home') {
    const unfinished = [...clockDrafts.keys()].some((k) =>
      k.startsWith(S.actor.id + '~' + S.date + '~')
    );
    if (unfinished && $('#home-date')) {
      const alert = $('#home-rollover');
      alert.hidden = false;
      alert.innerHTML = `Today is ${esc(longDate(now))} in India. This entry is for ${esc(longDate(S.date))}. ${button('open-today', 'Open today', 'quiet')}`;
    } else {
      $('#main').innerHTML = '<h1>Home</h1><p role="status">Opening ' + esc(longDate(now)) + '…</p>';
      show('home', false).catch(onError);
    }
    return true;
  }
  if (S.page === 'sheet' && S.monthData)
    for (const row of all('.mobile-row[aria-current=date]')) row.removeAttribute('aria-current');
  return false;
}
function homeStats() {
  let minutes = 0,
    worked = 0,
    leave = 0;
  for (const d of monthDays(S.month)) {
    if (d > S.date) break;
    const f = fields(d),
      durationText = duration(f);
    if (durationText) {
      const [h, m] = durationText.split(':').map(Number);
      minutes += 60 * h + m;
      worked++;
    }
    if (f.leave) leave += Number(f.leave.split(':')[1]) / 2;
  }
  return [
    ['Hours logged', Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm'],
    ['Days worked', worked],
    ...(hasLeave() ? [['Leave taken', leave + (leave === 1 ? ' day' : ' days')]] : [])
  ]
    .map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`)
    .join('');
}
function renderHome() {
  $('#main').innerHTML =
    `<div class="home-page"><div class="home-intro"><div><p class="home-person">${esc(S.actor.name)}</p><h1>Home</h1></div>
    <button type="button" data-page="sheet" class="quiet">${uiIcon('sheet')} My timesheet</button></div>
    <section class="home-entry"><div class="home-entry-head"><div><span class="home-zone">India Standard Time</span><h2><time id="home-date" datetime="${S.date}">${esc(weekday(S.date) + ', ' + longDate(S.date, { day: 'numeric', month: 'long', year: 'numeric' }))}</time></h2></div><div>${indicator()}</div></div>
    <p role="status" id="home-rollover" hidden></p>${dayForm(S.date)}</section>
    <section class="home-stats"><h2>${esc(monthName(S.month + '-01'))} so far</h2><dl id="home-stats">${homeStats()}</dl></section></div>`;
  stateStatus();
  updateTopYear();
  refreshDayExtras();
}
function meetingSlot(d) {
  return editable() && S.employee === S.actor.id
    ? '<div data-meetings="' +
        d +
        '" class="meeting-suggestions" aria-label="Your calendar meetings"></div>'
    : '';
}
function leaveCalendarSlot(d, leave) {
  if (!editable()) return '';
  const buttons = leaveCalendarButtons(d, leave);
  return '<div data-calendar-leave="' + d + '" ' + (buttons ? '' : 'hidden') + '>' + buttons + '</div>';
}
function leaveCalendarButtons(d, leave) {
  const saved = S.entries.get(ident(S.employee, d))?.calendarEvent;
  if (!leave && !saved) return '';
  const open =
    saved?.link && /^https:\/\/(?:www\.google\.com\/calendar|calendar\.google\.com)\//.test(saved.link)
      ? `<a href="${esc(saved.link)}" target="_blank" rel="noopener">View calendar event</a>`
      : '';
  return (
    (leave && saved?.leave !== leave
      ? `<button class="quiet" type="button" data-add-leave="${d}">${uiIcon('today')} ${saved ? 'Update HR Leave calendar' : 'Add to HR Leave calendar'}</button>`
      : '') +
    open +
    (saved
      ? `<button type="button" class="textbtn" data-remove-leave="${d}">Remove from calendar</button>`
      : '')
  );
}
function drawMeetings(el, d, result) {
  if (!el?.isConnected || el.dataset.meetings !== d || S.employee !== S.actor.id) return;
  const title = '<strong>Your meetings</strong>';
  if (result.state === 'connect') {
    el.innerHTML =
      title +
      `<a data-calendar-connect data-issued="${Date.now()}" target="_blank" rel="noopener" href="${esc(result.url)}">Connect Google Calendar</a>`;
    return;
  }
  if (result.state === 'unavailable') {
    el.innerHTML = title + '<small>Calendar connection is awaiting Workspace setup.</small>';
    return;
  }
  if (result.state === 'error') {
    el.innerHTML =
      title + '<button class="textbtn" data-refresh-meetings>Try Google Calendar again</button>';
    return;
  }
  const existing = new Set(
    fields(d)
      .activities.split('\n')
      .map((s) => s.trim())
  );
  const events = result.events || [];
  el.innerHTML =
    title +
    (events.length
      ? '<div class="meeting-pills">' +
        events
          .map((m, i) => {
            const line = meetingLine(m),
              added = existing.has(line);
            return `<button type="button" data-meeting-index="${i}" title="${esc(line)}" aria-label="${esc((added ? 'Added ' : 'Add ') + line)}" ${added ? 'disabled' : ''}><span aria-hidden="true">${added ? '✓' : '+'}</span> <span>${esc(line)}</span></button>`;
          })
          .join('') +
        '</div>'
      : '<small>No meetings on your calendar for this day.</small>');
}
function meetingLine(m) {
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }).format(new Date(m.start)) +
    ' · ' +
    m.title.replace(/\s+/g, ' ').trim()
  );
}
async function fetchMeetings(el, force = false) {
  const date = el.dataset.meetings,
    employee = S.employee,
    key = employee + '~' + date;
  if (employee !== S.actor.id) return;
  const cached = meetingCache.get(key);
  if (!force && cached && Date.now() - cached.at < 120000)
    return drawMeetings(el, date, await cached.promise);
  el.innerHTML = '<strong>Your meetings</strong><small>Checking Google Calendar…</small>';
  const promise = api('meetings', { employee, date }).catch(() => ({ state: 'error' }));
  const item = { at: Date.now(), promise };
  meetingCache.set(key, item);
  if (meetingCache.size > 15) meetingCache.delete(meetingCache.keys().next().value);
  const result = await promise;
  item.result = result;
  if (meetingCache.get(key) === item) drawMeetings(el, date, result);
}
function refreshDayExtras(force = false) {
  for (const el of all('[data-meetings]')) fetchMeetings(el, force).catch(onError);
}
async function changeLeaveCalendar(el) {
  const date = el.dataset.addLeave || el.dataset.removeLeave,
    employee = S.employee;
  el.disabled = true;
  try {
    await flushPersonEdits((i) => i.employee === employee && i.date === date);
    const result = await api('leaveCalendarEvent', { employee, date, remove: !!el.dataset.removeLeave });
    const entry = S.entries.get(ident(employee, date));
    if (entry) entry.calendarEvent = result.leave ? result : null;
    invalidateMonths(employee);
    if (S.employee !== employee) return;
    const slot = $('[data-calendar-leave="' + date + '"]');
    if (slot) {
      slot.innerHTML = leaveCalendarButtons(date, fields(date).leave);
      slot.hidden = !slot.innerHTML;
    }
    announce(result.leave ? 'Added to the HR Leave calendar' : 'Removed from the HR Leave calendar');
  } finally {
    el.disabled = false;
  }
}
function addMeeting(el) {
  const slot = el.closest('[data-meetings]'),
    date = slot.dataset.meetings;
  if (S.employee !== S.actor.id || !editable()) return;
  const data = meetingCache.get(S.employee + '~' + date)?.result,
    meeting = data?.events?.[Number(el.dataset.meetingIndex)];
  const input = $(
    '[data-field=activities][data-date="' + date + '"]',
    el.closest('.formgrid') || $('#main')
  );
  if (!meeting || !input) return;
  const line = meetingLine(meeting);
  if (
    !input.value
      .split('\n')
      .map((s) => s.trim())
      .includes(line)
  ) {
    const next = input.value + (input.value && !input.value.endsWith('\n') ? '\n' : '') + line;
    if (next.length > input.maxLength)
      throw Error('Make room in Activity description before adding this meeting.');
    input.value = next;
    handleField(input, true);
  }
  drawMeetings(slot, date, data);
}
document.addEventListener('beforeinput', (e) => {
  if (S.page === 'home' && e.target.dataset.field && rollHome() && !e.target.isConnected)
    e.preventDefault();
});
function resumePersonalDay() {
  rollHome();
  if (S.calendarConnecting) {
    S.calendarConnecting = false;
    refreshDayExtras(true);
  }
}
window.addEventListener('focus', resumePersonalDay);
window.addEventListener('pageshow', resumePersonalDay);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resumePersonalDay();
});
document.addEventListener('click', (e) => {
  const link = e.target.closest('[data-calendar-connect]');
  if (!link) return;
  S.calendarConnecting = true;
  if (Date.now() - Number(link.dataset.issued) < 7 * 60000) return;
  e.preventDefault();
  const popup = window.open('about:blank', '_blank');
  if (popup) popup.opener = null;
  const slot = link.closest('[data-meetings]');
  fetchMeetings(slot, true)
    .then(() => {
      const url = slot.querySelector('[data-calendar-connect]')?.href;
      if (popup && url) popup.location.replace(url);
      else {
        popup?.close();
        if (url) announce('Your connection link is ready. Select Connect Google Calendar.');
      }
    })
    .catch((e) => {
      popup?.close();
      onError(e);
    });
});
