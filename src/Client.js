'use strict';
(() => {
  __ICON_CODE__;
  __MOTION_CODE__;
  const $ = (s, root = document) => root.querySelector(s),
    all = (s, root = document) => [...root.querySelectorAll(s)];
  const esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const pad = (n) => String(n).padStart(2, '0'),
    ISO = (d) => d.toISOString().slice(0, 10),
    utc = (d) => new Date(d + 'T12:00:00Z');
  const longDate = indiaDate_;
  const weekday = (d) => longDate(d, { weekday: 'long' }),
    monthName = (d) => longDate(d, { month: 'long', year: 'numeric' });
  const short = (d) => longDate(d, { day: 'numeric', month: 'short' }),
    monthShift = (m, n) => {
      const d = utc(m + '-01');
      d.setUTCMonth(d.getUTCMonth() + n);
      return ISO(d).slice(0, 7);
    };
  const monthDays = (m) => {
    const last = new Date(Date.parse(monthShift(m, 1) + '-01T12:00:00Z') - 86400000).getUTCDate();
    return Array.from({ length: last }, (_, i) => m + '-' + pad(i + 1));
  };
  const fiscal = (d) => Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) < 4 ? 1 : 0),
    uid = () => crypto.randomUUID();
  const empty = { checkIn: '', checkOut: '', activities: '', leave: '', reflection: '' };
  const S = {
    page: 'sheet',
    actor: null,
    people: [],
    employee: '',
    date: '',
    month: '',
    view: 'grid',
    expanded: '',
    entries: new Map(),
    years: [],
    reason: '',
    seq: 0,
    monthData: null
  };
  let queue, flashTimer, tabId, clockDraftKey;
  const cachedMonths = new Map();
  const sheetExports = new Map();
  const fetchingMonths = new Map();
  const narrowCalendar = matchMedia('(max-width:760px)');
  narrowCalendar.addEventListener('change', () => {
    if (S.page === 'sheet' && S.monthData) renderSheet(true);
  });
  function invalidateMonths(employee) {
    for (const map of [cachedMonths, fetchingMonths])
      for (const key of map.keys()) if (!employee || key.startsWith(employee + '~')) map.delete(key);
  }
  function fetchMonth(employee, month) {
    const key = employee + '~' + month;
    const cached = cachedMonths.get(key);
    if (cached && Date.now() - cached.at < 60000) return Promise.resolve(cached.data);
    if (fetchingMonths.has(key)) return fetchingMonths.get(key);
    const request = readCalendar('month', { employee, month, window: true })
      .then((data) => {
        if (fetchingMonths.get(key) === request) cacheMonth(employee, month, data);
        return data;
      })
      .finally(() => {
        if (fetchingMonths.get(key) === request) fetchingMonths.delete(key);
      });
    fetchingMonths.set(key, request);
    return request;
  }
  let hoverTimer;
  function calendarIntent(e) {
    const el = e.target.closest?.('[data-person],[data-action="prev"],[data-action="next"]');
    if (!S.actor || !el || (e.type === 'pointerover' && el.contains(e.relatedTarget))) return;
    clearTimeout(hoverTimer);
    const employee = el.dataset.person || S.employee;
    const month = el.dataset.person
      ? S.today.slice(0, 7)
      : monthShift(S.month, el.dataset.action === 'prev' ? -1 : 1);
    hoverTimer = setTimeout(() => {
      if (el.isConnected && (el.matches(':hover') || el === document.activeElement))
        fetchMonth(employee, month).catch(() => {});
    }, 150);
  }
  document.addEventListener('pointerover', calendarIntent);
  document.addEventListener('focusin', calendarIntent);
  function cacheMonth(employee, month, data) {
    if (data.nearby) {
      for (const neighbour of data.nearby) cacheMonth(employee, neighbour.month, neighbour.data);
      data = { ...data };
      delete data.nearby;
    }
    const key = employee + '~' + month;
    cachedMonths.delete(key);
    cachedMonths.set(key, { data, at: Date.now() });
    if (cachedMonths.size > 12) cachedMonths.delete(cachedMonths.keys().next().value);
  }
  let clockDrafts = new Map();
  const isClock = (field) => field === 'checkIn' || field === 'checkOut';
  const fieldText = (field, value) => (isClock(field) ? displayClock_(value) : value);
  const clockKey = (d, k) => ident(S.employee, d) + '~' + k;
  function clockDraft(d, k, text) {
    const key = clockKey(d, k);
    if (text === null) {
      if (!clockDrafts.delete(key)) return;
    } else clockDrafts.set(key, text);
    try {
      if (clockDrafts.size) sessionStorage.setItem(clockDraftKey, JSON.stringify([...clockDrafts]));
      else sessionStorage.removeItem(clockDraftKey);
    } catch {
      // The current editor still holds the draft when browser storage is unavailable.
    }
    stateStatus();
  }
  function announce(msg) {
    const a = $('#announcement');
    a.textContent = msg;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      a.textContent = '';
    }, 4500);
  }
  async function api(method, params = {}) {
    if (S.actor && method !== 'bootstrap')
      params = { ...params, expectedActor: S.actor.id, expectedGeneration: S.generation };
    let response;
    if (window.google?.script?.run)
      response = await new Promise((resolve, reject) =>
        google.script.run.withSuccessHandler(resolve).withFailureHandler(reject).rpc(method, params)
      );
    else {
      const r = await fetch('/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, params })
      });
      response = await r.json();
    }
    if (!response.ok) {
      if (response.code === 'restored' && S.appUrl) {
        invalidateMonths();
        modal(
          'Timesheet restored',
          '<p>' +
            esc(response.message) +
            '</p><a class="primary" target="_top" href="' +
            esc(S.appUrl) +
            '">Reopen timesheet</a>'
        );
      }
      const e = new Error(response.message || 'The service could not finish.');
      e.code = response.code;
      throw e;
    }
    return response.result;
  }
  async function readCalendar(method, params) {
    // Google can complete an execution without delivering its callback to the page.
    let retryTimer, deadline;
    const recovery = new Promise((resolve, reject) => {
      retryTimer = setTimeout(() => api(method, params).then(resolve, reject), 8000);
      deadline = setTimeout(
        () => reject(new Error('The calendar took too long to open. Please try again.')),
        20000
      );
    });
    try {
      return await Promise.race([api(method, params), recovery]);
    } finally {
      clearTimeout(retryTimer);
      clearTimeout(deadline);
    }
  }
  const ident = (employee, date) => employee + '~' + date,
    person = () => S.people.find((p) => p.id === S.employee);
  const hr = () => S.actor && ['hr', 'owner'].includes(S.actor.role),
    other = () => S.employee !== S.actor.id;
  const editable = () => S.monthData?.editable && (!other() || S.reason.trim());
  const hasLeave = () => S.monthData?.leaveEligible !== false;
  const canOpen = (id) => S.people.some((p) => p.id === id && p.canOpen);
  function fields(d) {
    return queue.overlay(S.employee, d, S.entries.get(ident(S.employee, d))?.fields || empty);
  }
  function duration(v) {
    if (!v.checkIn || !v.checkOut) return '';
    const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
    const n = mins(v.checkOut) - mins(v.checkIn);
    return n > 0 ? pad(Math.floor(n / 60)) + ':' + pad(n % 60) : '';
  }
  function button(action, label, cls = '', icon = '') {
    return (
      '<button type="button" data-action="' +
      action +
      '" class="' +
      cls +
      '">' +
      (icon ? uiIcon(icon) : '') +
      '<span class="action-label">' +
      esc(label) +
      '</span>' +
      '</button>'
    );
  }
  function selected(a, b) {
    return a === b ? ' selected' : '';
  }
  function typesOn(d) {
    return (
      [...(S.monthData?.versions || [])].reverse().find((v) => v.from <= d)?.types ||
      S.monthData?.types ||
      {}
    );
  }
  function leaveOptions(d, val) {
    let s = '<option value="">None</option>';
    const map = typesOn(d);
    const rule = [...(S.monthData?.versions || [])].reverse().find((v) => v.from <= d);
    for (const [key, name] of Object.entries(map))
      for (const n of [2, 1])
        s +=
          '<option value="' +
          esc(key + ':' + n) +
          '"' +
          (key === 'casual' && (S.monthData.intern || rule?.casualFrom > d) && val !== key + ':' + n
            ? ' disabled'
            : '') +
          selected(val, key + ':' + n) +
          '>' +
          esc(name + (n === 1 ? ' · half day' : '')) +
          '</option>';
    if (val && !Object.hasOwn(map, val.split(':')[0]))
      s += '<option selected value="' + esc(val) + '">' + esc(val) + '</option>';
    return s;
  }
  function leaveTone(value) {
    const bank = (value || '').split(':')[0];
    return ['comp', 'care', 'casual'].includes(bank) ? bank : bank ? 'custom' : 'none';
  }
  function leaveChip(d, v, compact = false) {
    if (!hasLeave() || !v) return '';
    const name = typesOn(d)[v.split(':')[0]] || v,
      half = v.endsWith(':1'),
      full = name + (half ? ' · half day' : '');
    return `<span class="leave-chip" data-leave-tone="${leaveTone(v)}" title="${esc(full)}" aria-label="${esc(full)}">${esc(compact && half ? '½ ' + name : full)}</span>`;
  }
  function control(d, k, v, full = false) {
    const common =
      ' data-field="' +
      k +
      '" data-date="' +
      d +
      '" aria-label="' +
      esc(
        {
          checkIn: 'Check-in',
          checkOut: 'Check-out',
          activities: 'Activities',
          leave: 'Leave',
          reflection: 'Reflections'
        }[k] +
          ' for ' +
          short(d)
      ) +
      '"';
    if (!editable() && k === 'leave' && v) return leaveChip(d, v);
    if (!editable())
      return (
        '<span class="note">' +
        esc(
          k === 'leave' && v
            ? (typesOn(d)[v.split(':')[0]] || v) + (v.endsWith(':1') ? ' · half day' : '')
            : fieldText(k, v) || '–'
        ) +
        '</span>'
      );
    if (isClock(k)) {
      const draft = clockDrafts.get(clockKey(d, k)),
        example = k === 'checkIn' ? '9:00 am' : '5:00 pm';
      return (
        '<input type="text" data-clock="1" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="20"' +
        (draft !== undefined && readClock_(draft) === null ? ' aria-invalid="true"' : '') +
        common +
        ' placeholder="' +
        (full ? (k === 'checkIn' ? 'Start time' : 'End time') : '') +
        '" title="India time, for example ' +
        example +
        '" value="' +
        esc(draft ?? displayClock_(v)) +
        '">'
      );
    }
    if (k === 'leave')
      return (
        '<select class="leave-choice" data-leave-tone="' +
        leaveTone(v) +
        '"' +
        common +
        '>' +
        leaveOptions(d, v) +
        '</select>'
      );
    return (
      '<textarea' +
      common +
      ' rows="' +
      (full ? 3 : 2) +
      '" maxlength="' +
      (k === 'activities' ? 12000 : 3000) +
      '" placeholder="' +
      (k === 'activities' ? 'Add activities' : 'Weather, mood or work location') +
      '">' +
      esc(v) +
      '</textarea>'
    );
  }
  function num(v) {
    return v === undefined ? '–' : String(v / 2);
  }
  function labelControl(name, html) {
    return '<label class="field"><span>' + name + '</span>' + html + '</label>';
  }
  function traceNotes(d) {
    const t = S.monthData.traces[d] || {};
    const entry = S.entries.get(ident(S.employee, d));
    const textTrace = t.allocations?.length
      ? (entry?.reconstructed ? 'Reconstructed credit links from ' : 'Credits used from ') +
        t.allocations.map((c) => indiaDate_(c.id) + ' (' + c.units / 2 + ' day)').join(', ')
      : '';
    const settlements = (t.settlements || [])
      .map((c) => c.units / 2 + ' day applied to ' + indiaDate_(c.id))
      .join(', ');
    return (
      (entry?.assignedCarryDate
        ? '<p class="sub">Rubaroo assigned this date for a comp-off credit carried forward from the previous financial year.</p>'
        : '') +
      (textTrace ? '<p class="sub">' + esc(textTrace) + '</p>' : '') +
      (t.shortfall ? '<p class="sub">Shortfall when booked: ' + t.shortfall / 2 + ' day.</p>' : '') +
      (settlements ? '<p class="sub">' + esc(settlements) + '</p>' : '')
    );
  }
  function dayForm(d) {
    const v = fields(d),
      t = S.monthData.traces[d] || {},
      reserved = v.leave === 'comp:2' ? 1 : v.leave === 'comp:1' ? 0.5 : 0;
    const calc =
      '<div class="field"><span>Total hours</span><output class="calculated" data-total="' +
      d +
      '">' +
      (duration(v) || '–') +
      '</output></div>';
    const leave = hasLeave()
      ? '<div>' +
        labelControl('Leave', control(d, 'leave', v.leave)) +
        leaveCalendarSlot(d, v.leave) +
        '</div>'
      : '';
    const credits = hasLeave()
      ? `<div class="banknums"><span><small>Comp-off earned</small><b data-earned="${d}">${num(t.earned ?? (v.checkOut ? 0 : undefined))}</b></span><span><small>Comp-off used</small><b data-used="${d}">${reserved}</b></span></div>`
      : '';
    return (
      `<div class="formgrid${hasLeave() ? '' : ' time-only'}"><div class="times">` +
      labelControl('Check-in', control(d, 'checkIn', v.checkIn, true)) +
      labelControl('Check-out', control(d, 'checkOut', v.checkOut, true)) +
      calc +
      '</div>' +
      leave +
      '<div>' +
      labelControl('Activity description', control(d, 'activities', v.activities, true)) +
      meetingSlot(d) +
      '</div>' +
      '<div>' +
      credits +
      labelControl('Reflections', control(d, 'reflection', v.reflection, true)) +
      '</div></div>' +
      (hasLeave() ? `<div data-trace="${d}">${traceNotes(d)}</div>` : '') +
      (S.monthData.labels[d] ? '<p class="daylabel">' + esc(S.monthData.labels[d]) + '</p>' : '')
    );
  }
  function indicator() {
    return '<span data-status class="status" role="status"></span><button type="button" data-action="review" class="textbtn" hidden>Review edits</button>';
  }
  function stateStatus() {
    if (!queue) return;
    let label = 'All changes saved',
      cls = 'status';
    const blocked = queue.items.some((i) => i.block),
      failed = queue.items.some((i) => i.retries > 0);
    if (blocked) {
      label = 'An edit needs attention';
      cls += ' problem';
    } else if (clockDrafts.size) {
      label = 'Finish the time, for example 9:05 am';
      cls += ' pending';
    } else if (queue.items.length) {
      label =
        navigator.onLine === false
          ? 'Offline · changes pending'
          : failed
            ? 'Changes pending · retrying'
            : queue.running
              ? 'Saving…'
              : 'Changes pending';
      cls += ' pending';
    }
    if (queue.storageIssue && queue.items.length) {
      label += ' · keep this tab open';
      cls += ' problem';
    }
    for (const el of all('[data-status]')) {
      el.className = cls;
      el.hidden = !editable() && !queue.items.length && !clockDrafts.size;
      if (el.textContent !== label) el.textContent = label;
    }
    for (const b of all('[data-action=review]')) b.hidden = !blocked && !failed;
  }
  function datePicker(id, date, label) {
    return `<span class="date-picker"><input type="date" id="${id}" aria-label="${label}" value="${esc(date)}"><time aria-hidden="true" datetime="${esc(date)}">${esc(longDate(date))}</time></span>`;
  }
  function monthToolbar() {
    return (
      '<div class="bar calendar-toolbar"><div class="month-tools"><h2>' +
      esc(monthName(S.month + '-01')) +
      '</h2>' +
      '<div class="month-paging" role="group" aria-label="Change month">' +
      button('prev', 'Previous month', 'quiet', 'prev') +
      button('next', 'Next month', 'quiet', 'next') +
      '</div>' +
      datePicker('jump', S.date, 'Go to date') +
      button('today', 'Today', 'quiet', 'today') +
      '</div><div class="seg" role="group" aria-label="Calendar view"><button data-action="grid" aria-pressed="' +
      (S.view === 'grid') +
      '">' +
      uiIcon('sheet') +
      'Calendar</button><button data-action="day" aria-pressed="' +
      (S.view === 'day') +
      '">' +
      uiIcon('day') +
      'Day editor</button></div></div>'
    );
  }
  function creditChip(d) {
    if (!hasLeave()) return '';
    const units = S.monthData.traces[d]?.earned ?? S.entries.get(ident(S.employee, d))?.earn ?? 0;
    if (!units) return '';
    const text = units === 1 ? 'Half a day of comp-off earned' : units / 2 + ' day of comp-off earned';
    return `<span class="earned-chip" title="${esc(text)}"><span aria-hidden="true">+${units === 1 ? '½' : units / 2} comp-off</span><span class="sr-only">${esc(text)}</span></span>`;
  }
  function mobileSummary(d, v) {
    return [duration(v), S.monthData.labels[d]].filter(Boolean).join(' · ');
  }
  function mobileDay(d) {
    const v = fields(d),
      isToday = d === S.today,
      expanded = d === S.expanded,
      summary = mobileSummary(d, v);
    return `<button type="button" class="mobile-row" data-expand="${d}" aria-expanded="${expanded}"${isToday ? ' aria-current="date"' : ''}><time class="row-date" datetime="${d}"><strong>${short(d)}</strong><span>${isToday ? 'Today · ' : ''}${weekday(d)}</span></time><span class="day-meta"><span data-row-leave="${d}">${leaveChip(d, v.leave, true)}</span><span data-row-credit="${d}">${creditChip(d)}</span><span class="row-summary" data-summary="${d}" title="${esc(summary)}">${esc(summary)}</span></span></button>${expanded ? '<div class="mobile-form">' + dayForm(d) + '</div>' : ''}`;
  }
  function positionDate(row, desiredTop) {
    const list = row?.closest('.mobile-list, .dates, .scroll');
    if (!list) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    const target = desiredTop ?? Math.max(0, (list.clientHeight - row.offsetHeight) / 2);
    list.scrollTop += top - target;
  }
  function sheetFocus() {
    const el = document.activeElement;
    if (!el?.closest('#main')) return '';
    if (['fy', 'jump', 'reason'].includes(el.id)) return '#' + el.id;
    if (el.dataset.open) return '[data-select="' + el.dataset.open + '"]';
    for (const key of ['expand', 'select', 'action']) {
      if (el.dataset[key]) return '[data-' + key + '="' + el.dataset[key] + '"]';
    }
    return '';
  }
  function renderSheet(scroll = false, focus = sheetFocus()) {
    const positions = scroll
      ? []
      : ['.mobile-list', '.dates', '.desktop-grid .scroll'].map((selector) => [
          selector,
          $(selector)?.scrollTop || 0
        ]);
    const days = monthDays(S.month),
      p = person(),
      fy = fiscal(S.date),
      years = [...new Set([...S.years, fy])].sort((a, b) => b - a);
    const head =
      '<div class="heading sheet-heading"><div class="sheet-title"><h1>' +
      esc(other() ? p.name + '’s timesheet' : 'My timesheet') +
      '</h1><div class="save-line">' +
      (editable() ? '' : '<span class="read-only">View only</span>') +
      indicator() +
      (S.instructions ? button('instructions', 'Staff instructions', 'textbtn') : '') +
      '</div></div><div class="sheet-actions"><details id="export-menu"><summary>' +
      uiIcon('export') +
      ' Export</summary><div class="export-formats">' +
      button('export-sheets', 'New Google Sheet', 'quiet', 'newSheet') +
      button('export-excel', 'Excel (.xlsx)', 'quiet') +
      button('export-pdf', 'PDF (.pdf)', 'quiet') +
      '</div></details>' +
      '</div></div><p id="sheet-export-ready" class="file-ready" role="status"></p><p id="excel-ready" class="file-ready" role="status"></p>';
    const reason =
      other() && hr()
        ? '<div class="banner"><label>Reason for HR corrections <input id="reason" maxlength="600" value="' +
          esc(S.reason) +
          '" placeholder="Enter a reason to edit this timesheet"></label></div>'
        : '';
    let desktop = '';
    if (!narrowCalendar.matches && S.view === 'grid') {
      const withLeave = hasLeave();
      const widths = withLeave ? [11, 9, 9, 7.5, 23, 11, 6.25, 6.25, 17] : [14, 11, 11, 9, 32, 23];
      const rows = days
        .map((d) => {
          const v = fields(d),
            t = S.monthData.traces[d] || {},
            label = S.monthData.labels[d],
            w = [0, 6].includes(utc(d).getUTCDay());
          return (
            '<tr data-row="' +
            d +
            '" class="' +
            (d === S.date ? 'selected ' : '') +
            (label ? 'holiday' : w ? 'weekend' : '') +
            '"><td><button class="datebtn" data-open="' +
            d +
            '"><strong>' +
            short(d) +
            (d === S.today ? ' <span class="marker">Today</span>' : '') +
            '</strong><small>' +
            weekday(d) +
            '</small></button>' +
            (label ? '<span class="daylabel">' + esc(label) + '</span>' : '') +
            '</td><td class="cin">' +
            control(d, 'checkIn', v.checkIn) +
            '</td><td class="cout">' +
            control(d, 'checkOut', v.checkOut) +
            '</td><td class="n" data-total="' +
            d +
            '">' +
            (duration(v) || '–') +
            '</td><td class="act">' +
            control(d, 'activities', v.activities) +
            (withLeave
              ? '</td><td>' +
                control(d, 'leave', v.leave) +
                '</td><td class="n" data-earned="' +
                d +
                '">' +
                num(t.earned ?? (v.checkOut ? 0 : undefined)) +
                '</td><td class="n" data-used="' +
                d +
                '">' +
                (v.leave.startsWith('comp:') ? Number(v.leave.slice(-1)) / 2 : v.checkOut ? '0' : '–')
              : '') +
            '</td><td>' +
            control(d, 'reflection', v.reflection) +
            '</td></tr>'
          );
        })
        .join('');
      desktop =
        '<div class="surface desktop-grid"><div class="scroll" role="region" aria-label="Monthly timesheet" tabindex="0"><table class="sheet"><colgroup>' +
        widths.map((w) => '<col style="width:' + w + '%">').join('') +
        '</colgroup><thead><tr>' +
        [
          'Date / day',
          'Check-in',
          'Check-out',
          'Total hours',
          'Activity description',
          ...(withLeave ? ['Leave', 'Comp-off earned', 'Comp-off used'] : []),
          'Reflections'
        ]
          .map(
            (x, i) =>
              '<th scope="col" class="' +
              ({ 1: 'cin', 2: 'cout', 4: 'act' }[i] || '') +
              '">' +
              x +
              '</th>'
          )
          .join('') +
        '</tr></thead><tbody>' +
        rows +
        '</tbody></table></div>' +
        (editable()
          ? '<div class="foot"><span class="sub">Tab moves between fields. Ctrl + Enter moves to the next date.</span></div>'
          : '') +
        '</div>';
    } else if (!narrowCalendar.matches) {
      const list = days
        .map(
          (d) =>
            '<button data-select="' +
            d +
            '" aria-current="' +
            (d === S.date ? 'date' : 'false') +
            '"><span class="number">' +
            d.slice(-2) +
            '</span><span class="desc"><strong>' +
            weekday(d) +
            '</strong><small data-summary="' +
            d +
            '">' +
            esc(duration(fields(d)) || S.monthData.labels[d] || 'No completed hours') +
            '</small></span>' +
            (d === S.today ? '<span class="marker">Today</span>' : '') +
            '</button>'
        )
        .join('');
      desktop =
        '<div class="surface editor desktop-grid"><div class="dates" aria-label="Dates">' +
        list +
        '</div><section class="editorbody"><div class="panelhead"><h2>' +
        longDate(S.date, { weekday: 'long', day: 'numeric', month: 'long' }) +
        '</h2></div>' +
        dayForm(S.date) +
        '<div class="dayfooter group">' +
        button('prevday', 'Previous day') +
        button('nextday', 'Next day', 'primary') +
        '</div></section></div>';
    }
    const mobile = !narrowCalendar.matches
      ? ''
      : '<div class="mobile-list surface">' + days.map(mobileDay).join('') + '</div>';
    $('#main').innerHTML = head + monthToolbar() + reason + desktop + mobile;
    displaySheetExport();
    if (focus) $(focus)?.focus({ preventScroll: true });
    for (const [selector, offset] of positions) {
      const list = $(selector);
      if (list) list.scrollTop = offset;
    }
    if (scroll)
      requestAnimationFrame(() => {
        const el = narrowCalendar.matches
          ? $('[data-expand="' + S.date + '"]')
          : S.view === 'day'
            ? $('[data-select="' + S.date + '"]')
            : $('[data-row="' + S.date + '"]');
        positionDate(el, el?.hasAttribute('data-expand') ? 50 : undefined);
      });
    updateTopYear();
    stateStatus();
    refreshDayExtras();
    grow();
  }
  function grow() {
    if (!$('.sheet')?.offsetWidth) return;
    const boxes = all('.sheet textarea');
    for (const el of boxes) el.style.height = 'auto';
    const heights = boxes.map((el) => Math.min(180, Math.max(42, el.scrollHeight + 2)));
    boxes.forEach((el, i) => (el.style.height = heights[i] + 'px'));
  }
  function remember(employee, entry) {
    if (!entry) return;
    const key = ident(employee, entry.date),
      old = S.entries.get(key);
    if (!old || old.version <= entry.version) S.entries.set(key, entry);
  }
  async function loadSheet(scroll = true) {
    const seq = ++S.seq,
      employee = S.employee,
      month = S.month;
    const focus = sheetFocus();
    const main = $('#main');
    const key = employee + '~' + month;
    const cached = cachedMonths.get(key);
    let data = cached && Date.now() - cached.at < 60000 ? cached.data : null;
    if (!data && !S.monthData)
      main.innerHTML =
        '<div aria-busy="true"><h1>' +
        esc(other() ? person().name + '’s timesheet' : 'My timesheet') +
        '</h1><p role="status">Loading entries for ' +
        esc(monthName(month + '-01')) +
        '…</p><div class="loading-dates" aria-hidden="true">' +
        monthDays(month)
          .map((d) => '<div><strong>' + short(d) + '</strong> ' + weekday(d) + '</div>')
          .join('') +
        '</div></div>';
    try {
      if (!data) data = await fetchMonth(employee, month);
      if (seq !== S.seq || !['sheet', 'home'].includes(S.page)) return;
      // The previous deployment supplied year choices in a separate response.
      if (!Array.isArray(data.years)) {
        data = { ...data, years: await readCalendar('years', { employee }) };
        if (seq === S.seq) cacheMonth(employee, month, data);
      }
      if (seq !== S.seq || !['sheet', 'home'].includes(S.page)) return;
      S.monthData = data;
      S.years = data.years;
      for (const e of data.entries) remember(employee, e);
      if (S.page === 'home') return renderHome();
      renderSheet(scroll, document.activeElement === document.body ? focus : sheetFocus());
    } catch (error) {
      if (seq !== S.seq || !['sheet', 'home'].includes(S.page)) return;
      cachedMonths.delete(key);
      S.monthData = null;
      main.innerHTML =
        '<h1>Timesheet</h1><p role="alert">' +
        esc(error.message) +
        '</p>' +
        button('retry-sheet', 'Try again');
    }
  }
  async function goDate(d, scroll = true) {
    if (!/^\d{4}-\d\d-\d\d$/.test(d)) return;
    const month = d.slice(0, 7),
      changed = S.month !== month;
    S.date = d;
    S.expanded = d;
    S.month = month;
    if (changed) S.monthData = null;
    if (changed || !S.monthData) await loadSheet(scroll);
    else renderSheet(scroll);
  }
  function paintSelection(d) {
    if (S.page === 'home') return;
    S.date = d;
    const j = $('#jump');
    if (j && j.value !== d) {
      j.value = d;
      const stamp = j.nextElementSibling;
      stamp.dateTime = d;
      stamp.textContent = longDate(d);
    }
    const old = $('.sheet tr.selected');
    if (old?.dataset.row !== d) {
      old?.classList.remove('selected');
      $('[data-row="' + d + '"]')?.classList.add('selected');
    }
  }
  const dialog = $('#dialog');
  let dialogOpener;
  const downloadUrls = new Map();
  function bytesBase64(bytes) {
    let result = '';
    for (let i = 0; i < bytes.length; i += 24576)
      result += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
    return result;
  }
  function downloadBytes(name, bytes, type, slot, label) {
    const blobUrl = bytes.length > 1024 * 1024 ? URL.createObjectURL(new Blob([bytes], { type })) : '';
    const url = blobUrl || 'data:' + type + ';base64,' + bytesBase64(bytes);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.target = '_self';
    link.textContent = label;
    if (slot) {
      const old = downloadUrls.get(type);
      if (old) URL.revokeObjectURL(old);
      if (blobUrl) downloadUrls.set(type, blobUrl);
      else downloadUrls.delete(type);
      slot.replaceChildren(document.createTextNode('File ready. '), link);
    } else document.body.appendChild(link);
    link.click();
    if (!slot) {
      link.remove();
      if (blobUrl) setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    }
  }
  async function flushPersonEdits(predicate) {
    const pending = () => queue.items.some(predicate);
    if (!pending()) return;
    const end = Date.now() + 10000;
    while (queue.running && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 60));
    await queue.flush(true);
    if (pending()) throw Error('Your edits are waiting to save. Try again after they have saved.');
  }
  function sheetExportKey() {
    return S.actor.id + '~' + S.employee + '~' + fiscal(S.date);
  }
  function displaySheetExport() {
    const slot = $('#sheet-export-ready');
    if (!slot) return;
    const item = sheetExports.get(sheetExportKey());
    if (!item) return;
    const button = $('[data-action="export-sheets"]');
    button.disabled = item.pending;
    if (item.pending) slot.textContent = 'Creating your Google Sheet…';
    else if (item.url) {
      const link = document.createElement('a');
      link.href = item.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Open Google Sheet';
      slot.replaceChildren('Your Google Sheet is ready. ', link);
    } else if (item.error) {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'textbtn';
      retry.dataset.action = 'export-sheets';
      retry.textContent = 'Try again';
      slot.replaceChildren(item.error + ' ', retry);
    }
  }
  function openSheetWindow() {
    let tab;
    try {
      tab = window.open('about:blank', '_blank');
      if (tab) {
        tab.opener = null;
        tab.document.documentElement.lang = 'en-IN';
        tab.document.title = 'Creating Google Sheet';
        tab.document.body.style.cssText = 'font:1rem/1.6 system-ui;margin:10vh 8vw';
        const heading = tab.document.createElement('h1');
        heading.textContent = 'Creating your Google Sheet…';
        tab.document.body.append(heading, 'You can keep using the timesheet while it opens.');
      }
      return tab;
    } catch {
      return tab;
    }
  }
  async function exportGoogleSheet(button) {
    const key = sheetExportKey(),
      employee = S.employee,
      year = fiscal(S.date);
    let item = sheetExports.get(key);
    if (item?.pending) return;
    const tab = openSheetWindow();
    if (!item || item.url) item = { request: uid() };
    item.pending = true;
    sheetExports.set(key, item);
    const menu = button.closest('details') || $('#export-menu');
    menu.open = false;
    menu.querySelector('summary').focus();
    displaySheetExport();
    try {
      await flushPersonEdits((i) => i.employee === employee && fiscal(i.date) === year);
      const data = await api('exportTimesheet', {
        employee,
        year,
        format: 'sheets',
        request: item.request
      });
      const target = new URL(data.url);
      if (
        target.origin !== 'https://docs.google.com' ||
        !/^\/spreadsheets\/d\/[\w-]+\/edit$/.test(target.pathname)
      )
        throw Error('Google returned an incomplete link. Try the export again.');
      item.url = target.href;
      if (tab && !tab.closed) {
        try {
          tab.location.href = item.url;
        } catch {
          try {
            tab.close();
          } catch {}
        }
      }
    } catch (err) {
      try {
        tab?.close();
      } catch {}
      item.error = err.message || 'The Google Sheet could not be created. Try again.';
    } finally {
      item.pending = false;
      if (S.page === 'sheet' && sheetExportKey() === key) displaySheetExport();
    }
  }
  async function downloadTimesheet(button) {
    const pdf = button.dataset.action === 'export-pdf';
    if (button.disabled) return;
    const employee = S.employee,
      year = fiscal(S.date);
    button.disabled = true;
    const label = button.querySelector('.action-label');
    const oldLabel = label.textContent;
    label.textContent = 'Preparing file…';
    try {
      await flushPersonEdits((i) => i.employee === employee && fiscal(i.date) === year);
      const data = await api('exportTimesheet', { employee, year, format: pdf ? 'pdf' : 'xlsx' });
      const safe = data.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'Staff';
      downloadBytes(
        safe + ' - Timesheet FY ' + year + '-' + String(year + 1).slice(-2) + (pdf ? '.pdf' : '.xlsx'),
        pdf ? Uint8Array.from(atob(data.pdf), (c) => c.charCodeAt(0)) : timesheetWorkbook_(data, fflate),
        pdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        S.page === 'sheet' && S.employee === employee && fiscal(S.date) === year
          ? $('#excel-ready')
          : null,
        pdf ? 'Download the PDF file' : 'Download the Excel file'
      );
    } finally {
      button.disabled = false;
      label.textContent = oldLabel;
      const menu = button.closest('details');
      if (menu?.open) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    }
  }
  function modal(title, html, opener = document.activeElement, kind = '') {
    if (!dialog.open) dialogOpener = opener;
    dialog.dataset.kind = kind;
    $('#dialog-title').textContent = title;
    $('#dialog-body').innerHTML = html;
    if (!dialog.open) dialog.showModal();
    $('#dialog-body').scrollTop = 0;
    $('#close-dialog').focus({ preventScroll: true });
  }
  dialog.addEventListener('close', () => {
    if (dialogOpener?.isConnected) dialogOpener.focus({ preventScroll: true });
    dialogOpener = null;
  });
  dialog.addEventListener('click', (event) => {
    if (dialog.dataset.kind !== 'appearance' || event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close();
  });
  function appearanceDialog(opener) {
    const choice = (field, value, caption, sample) =>
      `<label class="appearance-choice"><input type="radio" name="appearance-${field}" data-appearance="${field}" value="${value}"><span>${sample}<span>${caption}</span>${field === 'palette' ? uiIcon('check') : ''}</span></label>`;
    const modes = appearance_.modes
      .map((v) => choice('mode', v, { system: 'System', light: 'Light', dark: 'Dark' }[v], uiIcon(v)))
      .join('');
    const palettes = Object.entries(appearance_.palettes)
      .map(
        ([v, name]) =>
          `<label class="palette-dot" title="${name}"><input type="radio" data-appearance="palette" name="appearance-palette" value="${v}" aria-label="${name}"><span class="swatches" data-swatch="${v}"><span class="swatch-echo" data-cue="ripple" aria-hidden="true"></span>${uiIcon('check')}</span><small>${name}</small></label>`
      )
      .join('');
    modal(
      'Appearance',
      `<fieldset class="choose-mode"><legend>Display mode</legend><div>${modes}</div></fieldset><fieldset class="choose-palette"><legend>Colour theme · <span id="palette-name"></span></legend><div>${palettes}</div></fieldset><p class="sub" id="appearance-note"></p>`,
      opener,
      'appearance'
    );
    appearance_.apply();
  }
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      dialog.close();
    }
  });
  function editReview(opener) {
    const items = queue.items.filter((i) => i.block || i.retries);
    modal(
      'Pending edits',
      items
        .map(
          (i) =>
            '<section><h3>' +
            esc(short(i.date)) +
            '</h3><p>' +
            esc(
              i.block === 'conflict'
                ? 'Someone changed this entry while you were editing it.'
                : i.message || 'Waiting to retry.'
            ) +
            '</p>' +
            (i.conflicts || [])
              .map(
                (k) =>
                  '<p>' +
                  esc(k) +
                  '</p><div class="conflictval">Your edit: ' +
                  esc(fieldText(k, i.patch[k])) +
                  '<br>Current entry: ' +
                  esc(fieldText(k, i.server?.[k])) +
                  '</div>'
              )
              .join('') +
            '<div class="group"><button data-resolve="' +
            esc(i.request) +
            '" data-keep="1">' +
            (i.block === 'conflict' ? 'Use my edit' : 'Retry') +
            '</button><button data-resolve="' +
            esc(i.request) +
            '" data-keep="0">Use current entry</button></div></section>'
        )
        .join(''),
      opener
    );
  }
  async function show(page, scroll = true) {
    if (page === 'dashboard' && !S.actor.dashboard) page = S.actor.hasTimesheet ? 'home' : 'team';
    S.page = page;
    if (page === 'home') {
      if (S.employee !== S.actor.id || S.month !== S.today.slice(0, 7)) S.monthData = null;
      S.employee = S.actor.id;
      S.date = S.today;
      S.month = S.today.slice(0, 7);
      S.expanded = S.today;
      S.reason = '';
    }
    updateTopYear();
    syncReminderAction();
    const seq = ++S.seq;
    const activeTab = page === 'sheet' && other() ? 'team' : page;
    buttonMotion.selectTab($('#tabs'), activeTab);
    if (page === 'sheet' || page === 'home') {
      await loadSheet(scroll);
      return;
    }
    if (page === 'team') return renderDirectory();
    if (page === 'instructions') return renderInstructions();
    if (page === 'dashboard') {
      if (S.actor.hasTimesheet === false) warmTeamCalendar();
      const asOf = S.balanceDate || S.today;
      const restoreDate = document.activeElement?.id === 'balance-date';
      $('#main').innerHTML =
        '<div class="leave-dashboard"><h1>Dashboard</h1><p role="status">Loading balances…</p></div>';
      let data;
      try {
        data = await api('dashboard', { date: asOf });
      } catch (error) {
        if (seq === S.seq)
          $('#main').innerHTML =
            '<div class="leave-dashboard"><h1>Dashboard</h1><p role="alert">' +
            esc(error.message) +
            '</p><button data-page="dashboard">Try again</button></div>';
        return;
      }
      if (seq !== S.seq) return;
      S.balances = data;
      $('#main').innerHTML = dashboardView(data, asOf);
      if (restoreDate && document.activeElement === document.body)
        $('#balance-date').focus({ preventScroll: true });
      return;
    }
    if (page === 'admin') {
      $('#main').innerHTML = '<h1>HR and operations</h1><p role="status">Opening HR and operations…</p>';
      let data;
      try {
        data = await api('admin');
      } catch (error) {
        if (seq === S.seq)
          $('#main').innerHTML =
            '<h1>HR and operations</h1><p role="alert">' +
            esc(error.message) +
            '</p><button data-page="admin">Try again</button>';
        return;
      }
      if (seq !== S.seq) return;
      if (S.admin?.settings.revision !== data.settings.revision) S.holidayDrafts = {};
      S.admin = data;
      setYearReminder(data.yearReminder);
      renderAdmin();
    }
  }
  function onError(e) {
    announce(e.message || String(e));
  }
  function openPerson(id) {
    if (!canOpen(id)) return;
    try {
      sessionStorage.setItem('rub-last-person.' + S.actor.id, id);
    } catch {}
    S.employee = id;
    S.reason = '';
    S.monthData = null;
    S.month = S.today.slice(0, 7);
    S.date = S.today;
    S.expanded = S.today;
    S.view = 'grid';
    return show('sheet');
  }
  function onClick(e) {
    const el = e.target.closest('button,a');
    if (!el) return;
    if (el.id === 'appearance-trigger') {
      buttonMotion.illustrate(el, 'settings-gear');
      return appearanceDialog(el);
    }
    if (el.dataset.mailTab) return emailTab(el.dataset.mailTab);
    if (el.hasAttribute('data-refresh-meetings'))
      return fetchMeetings(el.closest('[data-meetings]'), true);
    if (el.hasAttribute('data-meeting-index')) return addMeeting(el);
    if (el.dataset.addLeave || el.dataset.removeLeave) return changeLeaveCalendar(el);
    if (el.dataset.action === 'open-today') return show('home');
    if (el.dataset.guideJump) return document.getElementById(el.dataset.guideJump)?.focus();
    if (el.id === 'brand') {
      e.preventDefault();
      if (!S.actor) return;
      return S.actor.hasTimesheet ? show('home') : show('dashboard');
    }
    if (el.dataset.page)
      return el.dataset.page === 'sheet' ? openPerson(S.actor.id) : show(el.dataset.page);
    if (el.dataset.person) return openPerson(el.dataset.person);
    if (el.dataset.hrSection) return selectHrSection(el.dataset.hrSection);
    if (el.dataset.action === 'review-fy') {
      S.hrSection = 'year';
      if (S.page === 'admin' && S.admin) {
        switchHrYear(S.yearReminder.year);
        selectHrSection('year', true);
        return;
      }
      S.hrYear = S.yearReminder.year;
      return show('admin').then(() => {
        if (S.page === 'admin') $('#hr-year h2')?.focus({ preventScroll: true });
      });
    }
    if (el.dataset.showBank) {
      S.balanceBank = el.dataset.showBank;
      $('.leave-dashboard').dataset.bank = S.balanceBank;
      for (const button of all('[data-show-bank]'))
        button.setAttribute('aria-pressed', String(button === el));
      return;
    }
    if (el.dataset.balance) {
      const row = S.balances.find((r) => r.person.id === el.dataset.balance);
      if (!row) return;
      const banks = Object.entries(dashboardBanks)
        .map(([key, label]) => {
          const amounts = {
            Earned: row.detail[key].earned,
            Used: row.detail[key].used,
            Adjusted: row.detail[key].adjusted,
            Available: row[key]
          };
          if (key === 'comp') amounts['Expired unused'] = row.detail.comp.expired || 0;
          const figures = Object.entries(amounts)
            .map(
              ([metric, value]) =>
                `<div><dt>${metric}</dt><dd${value < 0 ? ' class="negative"' : ''}>${daysFormat.format(value)}</dd></div>`
            )
            .join('');
          return `<section class="bank-breakdown"><h3>${label}</h3><dl>${figures}</dl></section>`;
        })
        .join('');
      return modal(
        row.person.name + '’s leave',
        '<p class="sub">Financial year through ' +
          esc(longDate(row.asOf, { day: 'numeric', month: 'long', year: 'numeric' })) +
          '</p>' +
          banks +
          expiredCreditList(row.detail.comp.expiredCredits || []) +
          '<p class="sub">Available comp-off includes unexpired credits carried forward. The outstanding shortfall is ' +
          row.detail.comp.shortfall +
          (row.detail.comp.shortfall === 1 ? ' day.</p>' : ' days.</p>'),
        el
      );
    }
    if (el.dataset.open) {
      S.view = 'day';
      return goDate(el.dataset.open, false);
    }
    if (el.dataset.select) return goDate(el.dataset.select, false);
    if (el.dataset.expand) {
      const d = el.dataset.expand,
        list = el.closest('.mobile-list');
      const oldTop = el.getBoundingClientRect().top - list.getBoundingClientRect().top;
      S.date = d;
      S.expanded = S.expanded === d ? '' : d;
      const desiredTop = S.expanded ? Math.min(Math.max(0, oldTop), list.clientHeight / 4) : oldTop;
      renderSheet(false);
      positionDate($('[data-expand="' + d + '"]'), desiredTop);
      return;
    }
    if (el.dataset.resolve) {
      queue.resolve(el.dataset.resolve, el.dataset.keep === '1');
      $('#dialog').close();
      if (S.page === 'sheet') return loadSheet(false);
      return;
    }
    if (el.dataset.admin) return adminClick(el);
    if (el.id === 'close-dialog') return $('#dialog').close();
    const act = el.dataset.action;
    if (!act) return;
    if (act === 'export-sheets') return exportGoogleSheet(el);
    if (act === 'export-excel' || act === 'export-pdf') return downloadTimesheet(el);
    if (act === 'retry-sheet') return loadSheet();
    if (act === 'review') return editReview(el);
    if (act === 'instructions')
      return modal('Staff instructions', '<p class="note">' + esc(S.instructions) + '</p>', el);
    if (act === 'today') return goDate(S.today);
    if (act === 'prev' || act === 'next')
      return goDate(monthShift(S.month, act === 'prev' ? -1 : 1) + '-01');
    if (act === 'prevday' || act === 'nextday')
      return goDate(
        ISO(new Date(utc(S.date).getTime() + (act === 'prevday' ? -1 : 1) * 86400000)),
        false
      );
    if (act === 'grid' || act === 'day') {
      S.view = act;
      return renderSheet(true);
    }
  }
  document.addEventListener('click', (e) => {
    try {
      Promise.resolve(onClick(e)).catch(onError);
    } catch (err) {
      onError(err);
    }
  });
  function handleField(el, finished = false) {
    const d = el.dataset.date,
      k = el.dataset.field;
    if (!k || !editable() || (S.page === 'home' && d !== S.date)) return;
    let value = el.value;
    if (el.dataset.clock) {
      value = readClock_(value);
      const complete =
        /^\d{4}$/.test(el.value.trim()) ||
        /[ap]\.?(?:m\.?)?$/i.test(el.value.trim()) ||
        /^(noon|midnight|midday)$/i.test(el.value.trim());
      if (value === null || (!finished && !complete)) {
        clockDraft(d, k, el.value);
        if (finished && value === null) {
          el.setAttribute('aria-invalid', 'true');
          announce('Check the time. You can enter 1930, 19:30 or 7:30 pm.');
        }
        return;
      }
      el.removeAttribute('aria-invalid');
      clockDraft(d, k, null);
      if (finished) el.value = displayClock_(value);
    }
    if (k === 'leave') {
      el.dataset.leaveTone = leaveTone(value);
      for (const chip of all('[data-row-leave="' + d + '"]')) chip.innerHTML = leaveChip(d, value, true);
    }
    const before = fields(d)[k];
    if (before === value) return;
    paintSelection(d);
    queue.edit(S.employee, d, k, value, before, S.reason);
    const v = fields(d);
    if (S.page === 'home' && $('#home-stats')) $('#home-stats').innerHTML = homeStats();
    if (k === 'leave')
      for (const slot of all('[data-calendar-leave="' + d + '"]')) {
        slot.innerHTML = leaveCalendarButtons(d, v.leave);
        slot.hidden = !slot.innerHTML;
      }
    for (const o of all('[data-total="' + d + '"]')) o.textContent = duration(v) || '–';
    if (isClock(k)) {
      for (const summary of all('[data-summary="' + d + '"]')) {
        if (summary.classList.contains('row-summary'))
          summary.textContent = summary.title = mobileSummary(d, v);
        else summary.textContent = duration(v) || S.monthData.labels[d] || 'No completed hours';
      }
    }
    for (const o of all('[data-used="' + d + '"]'))
      o.textContent = v.leave.startsWith('comp:') ? String(Number(v.leave.slice(-1)) / 2) : '0';
    if (el.tagName === 'TEXTAREA' && el.closest('.sheet')) {
      el.style.height = 'auto';
      el.style.height = Math.min(180, Math.max(42, el.scrollHeight + 2)) + 'px';
    }
  }
  document.addEventListener('focusin', (e) => {
    if (e.target.dataset.field) paintSelection(e.target.dataset.date);
  });
  document.addEventListener('input', (e) => {
    if (e.target.matches('.hr-date input'))
      e.target.nextElementSibling.textContent = e.target.value
        ? longDate(e.target.value)
        : 'Choose date';
    if (e.target.dataset.field) handleField(e.target);
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    let task;
    if (t.dataset.appearance) {
      appearance_.set(t.dataset.appearance, t.value);
      buttonMotion.illustrate(t.closest('label'), 'appearance-' + t.dataset.appearance);
      return;
    }
    if (t.dataset.field) return handleField(t, true);
    if (t.id === 'fy') {
      const date = Number(t.value) === fiscal(S.today) ? S.today : t.value + '-04-01';
      if (S.page === 'dashboard' || (!S.actor.hasTimesheet && S.page !== 'sheet')) {
        S.balanceDate = Number(t.value) === fiscal(S.today) ? S.today : Number(t.value) + 1 + '-03-31';
        task = show('dashboard');
      } else if (S.page === 'sheet') task = goDate(date);
      else {
        S.employee = S.actor.id;
        S.monthData = null;
        S.date = date;
        S.expanded = date;
        S.month = date.slice(0, 7);
        S.reason = '';
        task = show('sheet');
      }
    }
    if (t.id === 'jump') task = goDate(t.value);
    if (t.id === 'balance-date' && t.value) {
      S.balanceDate = t.value;
      task = show('dashboard');
    }
    if (t.id === 'reason') {
      S.reason = t.value.trim();
      renderSheet(false);
    }
    if (t.id === 'admin-person') {
      renderPersonForm(t.value);
    }
    if (t.id === 'hr-sections') selectHrSection(t.value);
    if (t.id === 'hr-year-select') {
      switchHrYear(Number(t.value));
    }
    Promise.resolve(task).catch(onError);
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key === 'Enter' && t.dataset.clock) handleField(t, true);
    if (S.page === 'sheet' && e.key === 'Enter' && (e.ctrlKey || e.metaKey) && t.dataset.field) {
      e.preventDefault();
      const d = ISO(new Date(utc(t.dataset.date).getTime() + 86400000)),
        k = t.dataset.field;
      goDate(d, false)
        .then(() =>
          all('[data-date="' + d + '"][data-field="' + k + '"]')
            .find((el) => el.offsetWidth)
            ?.focus()
        )
        .catch(onError);
    }
  });
  window.addEventListener('online', () => queue?.flush(true));
  window.addEventListener('offline', stateStatus);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') queue?.flush(true);
  });
  window.addEventListener('beforeunload', (e) => {
    if (queue?.storageIssue && queue.items.length) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  async function setup() {
    const route = window.google?.script?.run ? document.body.dataset.launchRoute : location.search;
    const params = Object.fromEntries(new URLSearchParams(route));
    const b = await readCalendar('bootstrap', {
      calendar: true,
      window: true,
      employee: params.employee || '',
      date: params.date || '',
      view: params.view || ''
    });
    Object.assign(S, {
      actor: b.actor,
      balanceBank: b.actor.role === 'intern' ? 'care' : 'casual',
      orgYears: b.years || [],
      generation: b.generation || '',
      appUrl: b.appUrl,
      people: b.people,
      today: b.today,
      employee: b.actor.id,
      date: b.today,
      expanded: b.today,
      month: b.today.slice(0, 7),
      instructions: b.instructions,
      rules: b.rules
    });
    anchorIndiaDay(b.today, b.serverNow || new Date().toISOString());
    if (b.calendar) cacheMonth(b.calendar.employee, b.calendar.month, b.calendar.data);
    appearance_.connect(b.actor.email);
    $('#appearance-trigger').innerHTML = uiIcon('settings');
    $('#appearance-trigger').hidden = false;
    for (const tab of all('#tabs [data-page]'))
      tab.insertAdjacentHTML('afterbegin', uiIcon(tab.dataset.page));
    setYearReminder(b.yearReminder);
    $('#account-name').textContent = b.actor.name;
    $('#account-full-name').textContent = b.actor.name;
    $('#account-email').textContent = b.actor.email;
    $('#account-avatar').textContent = b.actor.name
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
    $('#account-menu summary').setAttribute('aria-label', 'Google account, ' + b.actor.email);
    $('#google-sign-in').hidden = true;
    $('#account-menu').hidden = false;
    $('#tabs').hidden = false;
    $('nav button[data-page=admin]').hidden = !hr();
    $('nav button[data-page=dashboard]').hidden = !b.actor.dashboard;
    $('nav button[data-page=home]').hidden = !b.actor.hasTimesheet;
    $('nav button[data-page=sheet]').hidden = !b.actor.hasTimesheet;
    let storage,
      hasStorage = false;
    try {
      storage = localStorage;
      tabId = sessionStorage.getItem('rub-tab') || uid();
      sessionStorage.setItem('rub-tab', tabId);
      hasStorage = true;
    } catch (e) {
      tabId = uid();
      storage = {
        getItem: () => null,
        setItem: () => {
          throw Error();
        },
        removeItem: () => {}
      };
    }
    clockDraftKey =
      'rubaroo.clocks.' + b.domain + '.' + b.actor.id + (S.generation ? '.' + S.generation : '');
    try {
      clockDrafts = new Map(JSON.parse(sessionStorage.getItem(clockDraftKey) || '[]'));
    } catch {
      clockDrafts = new Map();
    }
    const prefix =
        'rubaroo.drafts.' + b.domain + '.' + b.actor.id + '.' + (S.generation ? S.generation + '.' : ''),
      key = prefix + tabId;
    queue = new DraftQueue({
      storage,
      key,
      uid,
      send: (a) => api('saveDay', a),
      changed: stateStatus,
      accepted: (i, e, traces) => {
        invalidateMonths(i.employee);
        remember(i.employee, e);
        if (
          ['home', 'sheet'].includes(S.page) &&
          S.monthData &&
          S.employee === i.employee &&
          S.month === i.date.slice(0, 7)
        ) {
          if (traces) {
            S.monthData.traces = traces;
            for (const x of all('[data-earned]')) {
              const d = x.dataset.earned;
              x.textContent = num(traces[d]?.earned ?? (fields(d).checkOut ? 0 : undefined));
            }
            for (const x of all('[data-trace]')) x.innerHTML = traceNotes(x.dataset.trace);
          }
          const v = fields(i.date);
          for (const x of all('[data-row-credit]')) x.innerHTML = creditChip(x.dataset.rowCredit);
          const chip = $('[data-row-leave="' + i.date + '"]');
          if (chip) chip.innerHTML = leaveChip(i.date, v.leave, true);
          const summary = $('.row-summary[data-summary="' + i.date + '"]');
          if (summary) summary.textContent = summary.title = mobileSummary(i.date, v);
          for (const el of all('[data-date="' + i.date + '"][data-field]'))
            if (el !== document.activeElement) {
              const k = el.dataset.field;
              el.value =
                (isClock(k) ? clockDrafts.get(clockKey(i.date, k)) : undefined) ??
                fieldText(k, v[k]) ??
                '';
              if (k === 'leave') el.dataset.leaveTone = leaveTone(v[k]);
            }
        }
      }
    });
    // Keep separate tabs independent, and recover journals from closed tabs.
    if (navigator.locks && hasStorage) {
      navigator.locks.request(key, () => new Promise(() => {}));
      for (let i = 0; i < storage.length; i++) {
        const otherKey = storage.key(i);
        if (!otherKey || otherKey === key || !otherKey.startsWith(prefix)) continue;
        navigator.locks.request(otherKey, { ifAvailable: true }, (lock) => {
          if (!lock) return;
          try {
            const old = JSON.parse(storage.getItem(otherKey) || '[]');
            const ids = new Set(queue.items.map((v) => v.request));
            queue.items.push(...old.filter((v) => !ids.has(v.request)));
            queue.persist();
            if (!queue.storageIssue) storage.removeItem(otherKey);
            queue.schedule(0);
          } catch (e) {
            onError(e);
          }
        });
      }
    }
    const start = (params) => {
      const id = params.employee,
        d = params.date;
      if (['team', 'instructions'].includes(params.view) || (params.view === 'admin' && hr()))
        return show(params.view);
      if (params.view === 'dashboard') {
        if (/^\d{4}-\d\d-\d\d$/.test(d || '')) S.balanceDate = d;
        return show('dashboard');
      }
      if (id && canOpen(id)) S.employee = id;
      else if (id && b.actor.ownOnly) return show(b.actor.hasTimesheet ? 'home' : 'team');
      else if (!b.actor.hasTimesheet) return show('dashboard');
      if (d && /^\d{4}-\d\d-\d\d$/.test(d)) {
        S.date = d;
        S.expanded = d;
        S.month = d.slice(0, 7);
      }
      return show((!id && !d && params.view !== 'sheet') || params.view === 'home' ? 'home' : 'sheet');
    };
    await start(params);
  }
  __TEAM_CODE__;
  __DASHBOARD_CODE__;
  __ADMIN_CODE__;
  document.addEventListener(
    'toggle',
    (event) => {
      if (event.target.id === 'export-menu' && event.target.open)
        buttonMotion.illustrate(event.target.querySelector('summary'), 'export-icon');
    },
    true
  );
  document.addEventListener('click', (event) => {
    const exporting = $('#export-menu');
    if (exporting && !event.target.closest('#export-menu')) exporting.open = false;
    if (!event.target.closest('#account-menu')) $('#account-menu').open = false;
  });
  document.addEventListener('keydown', (event) => {
    const exporting = $('#export-menu');
    if (event.key === 'Escape' && exporting?.open) {
      exporting.open = false;
      exporting.querySelector('summary').focus();
    }
    const menu = $('#account-menu');
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  setup().catch((e) => {
    $('#main').innerHTML =
      '<h1>Rubaroo Timesheet</h1><p class="error">' +
      esc(e.message) +
      '</p><button id="reload">Try again</button>';
    if (e.code === 'forbidden') {
      const link = $('#google-sign-in').cloneNode(true);
      link.removeAttribute('id');
      link.hidden = false;
      link.textContent = 'Choose a Google account';
      $('#main').insertBefore(link, $('#reload'));
    }
    $('#reload').onclick = () => location.reload();
  });
})();
