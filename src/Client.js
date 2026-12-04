'use strict';
(() => {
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
    if (S.actor && method !== 'bootstrap') params = { ...params, expectedActor: S.actor.id };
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
      const e = new Error(response.message || 'The service could not finish.');
      e.code = response.code;
      throw e;
    }
    return response.result;
  }
  const ident = (employee, date) => employee + '~' + date,
    person = () => S.people.find((p) => p.id === S.employee);
  const hr = () => S.actor && ['hr', 'owner'].includes(S.actor.role),
    other = () => S.employee !== S.actor.id;
  const editable = () => S.monthData?.editable && (!other() || S.reason.trim());
  function fields(d) {
    return queue.overlay(S.employee, d, S.entries.get(ident(S.employee, d))?.fields || empty);
  }
  function duration(v) {
    if (!v.checkIn || !v.checkOut) return '';
    const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
    const n = mins(v.checkOut) - mins(v.checkIn);
    return n > 0 ? pad(Math.floor(n / 60)) + ':' + pad(n % 60) : '';
  }
  function button(action, label, cls = '') {
    return (
      '<button type="button" data-action="' +
      action +
      '" class="' +
      cls +
      '">' +
      esc(label) +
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
    for (const [key, name] of Object.entries(map))
      for (const n of [2, 1])
        s +=
          '<option value="' +
          esc(key + ':' + n) +
          '"' +
          selected(val, key + ':' + n) +
          '>' +
          esc(name + (n === 1 ? ' · half day' : '')) +
          '</option>';
    if (val && !Object.hasOwn(map, val.split(':')[0]))
      s += '<option selected value="' + esc(val) + '">' + esc(val) + '</option>';
    return s;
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
        '<input type="text" data-clock="1" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="12"' +
        common +
        ' placeholder="' +
        example +
        '" title="India time, for example ' +
        example +
        '" value="' +
        esc(draft ?? displayClock_(v)) +
        '">'
      );
    }
    if (k === 'leave') return '<select' + common + '>' + leaveOptions(d, v) + '</select>';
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
    return (
      '<div class="formgrid"><div class="times">' +
      labelControl('Check-in', control(d, 'checkIn', v.checkIn)) +
      labelControl('Check-out', control(d, 'checkOut', v.checkOut)) +
      calc +
      '</div>' +
      labelControl('Leave', control(d, 'leave', v.leave)) +
      labelControl('Activity description', control(d, 'activities', v.activities, true)) +
      '<div><div class="banknums"><span><small>Comp-off earned</small><b data-earned="' +
      d +
      '">' +
      num(t.earned ?? (v.checkOut ? 0 : undefined)) +
      '</b></span><span><small>Comp-off used</small><b data-used="' +
      d +
      '">' +
      reserved +
      '</b></span></div>' +
      labelControl('Reflections', control(d, 'reflection', v.reflection, true)) +
      '</div></div>' +
      '<div data-trace="' +
      d +
      '">' +
      traceNotes(d) +
      '</div>' +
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
      if (el.textContent !== label) el.textContent = label;
    }
    for (const b of all('[data-action=review]')) b.hidden = !blocked && !failed;
  }
  function monthToolbar() {
    return (
      '<div class="bar"><div class="group"><h2>' +
      esc(monthName(S.month + '-01')) +
      '</h2>' +
      button('prev', '‹') +
      button('next', '›') +
      button('today', 'Today') +
      '<input title="Go to date" aria-label="Go to date" type="date" class="datejump" id="jump" value="' +
      S.date +
      '"></div><div class="seg"><button data-action="grid" aria-pressed="' +
      (S.view === 'grid') +
      '">Calendar</button><button data-action="day" aria-pressed="' +
      (S.view === 'day') +
      '">Day editor</button></div></div>'
    );
  }
  function dateInfo(d) {
    return short(d) + (d === S.today ? ' · Today' : '');
  }
  function positionDate(row, desiredTop) {
    const list = row?.closest('.mobile-list, .dates, .scroll');
    if (!list) return;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    const target = desiredTop ?? Math.max(0, (list.clientHeight - row.offsetHeight) / 2);
    list.scrollTop += top - target;
  }
  function renderSheet(scroll = false) {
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
      '<div class="heading"><h1>' +
      esc(other() ? p.name + '’s timesheet' : 'My timesheet') +
      '</h1><div class="group">' +
      indicator() +
      (S.instructions ? button('instructions', 'Staff instructions', 'textbtn') : '') +
      '<label for="fy">Financial year</label><select id="fy">' +
      years
        .map(
          (y) =>
            '<option value="' +
            y +
            '"' +
            selected(y, fy) +
            '>' +
            y +
            '–' +
            String(y + 1).slice(-2) +
            '</option>'
        )
        .join('') +
      '</select></div></div>';
    const reason =
      other() && hr()
        ? '<div class="banner"><label>Reason for HR corrections <input id="reason" maxlength="600" value="' +
          esc(S.reason) +
          '" placeholder="Enter a reason to edit this timesheet"></label></div>'
        : '';
    let desktop = '';
    if (S.view === 'grid') {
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
            '</td><td>' +
            control(d, 'leave', v.leave) +
            '</td><td class="n" data-earned="' +
            d +
            '">' +
            num(t.earned ?? (v.checkOut ? 0 : undefined)) +
            '</td><td class="n" data-used="' +
            d +
            '">' +
            (v.leave.startsWith('comp:') ? Number(v.leave.slice(-1)) / 2 : v.checkOut ? '0' : '–') +
            '</td><td>' +
            control(d, 'reflection', v.reflection) +
            '</td></tr>'
          );
        })
        .join('');
      desktop =
        '<div class="surface desktop-grid"><div class="scroll"><table class="sheet"><colgroup>' +
        [11, 9, 9, 7.5, 23, 11, 6.25, 6.25, 17].map((w) => '<col style="width:' + w + '%">').join('') +
        '</colgroup><thead><tr>' +
        [
          'Date / day',
          'Check-in',
          'Check-out',
          'Total hours',
          'Activity description',
          'Leave',
          'Comp-off earned',
          'Comp-off used',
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
        '</tbody></table></div><div class="foot"><span class="sub">Tab moves between fields. Ctrl + Enter moves to the next date.</span></div></div>';
    } else {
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
            '</strong><small>' +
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
    const mobile =
      '<div class="mobile-list surface">' +
      days
        .map(
          (d) =>
            '<button class="mobile-row" data-expand="' +
            d +
            '" aria-expanded="' +
            (S.expanded === d) +
            '"><span><strong>' +
            esc(dateInfo(d)) +
            '</strong> · ' +
            weekday(d) +
            '</span><span class="sub">' +
            esc(duration(fields(d)) || S.monthData.labels[d] || '') +
            ' ' +
            (S.expanded === d ? '▴' : '▾') +
            '</span></button>' +
            (S.expanded === d ? '<div class="mobile-form">' + dayForm(d) + '</div>' : '')
        )
        .join('') +
      '</div>';
    $('#main').innerHTML = head + monthToolbar() + reason + desktop + mobile;
    for (const [selector, offset] of positions) {
      const list = $(selector);
      if (list) list.scrollTop = offset;
    }
    if (scroll)
      requestAnimationFrame(() => {
        const el = matchMedia('(max-width:700px)').matches
          ? $('[data-expand="' + S.date + '"]')
          : S.view === 'day'
            ? $('[data-select="' + S.date + '"]')
            : $('[data-row="' + S.date + '"]');
        positionDate(el, el?.hasAttribute('data-expand') ? 50 : undefined);
      });
    stateStatus();
    grow();
  }
  function grow() {
    for (const el of all('.sheet textarea'))
      if (el.offsetWidth) {
        el.style.height = 'auto';
        el.style.height = Math.min(180, Math.max(42, el.scrollHeight + 2)) + 'px';
      }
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
    const [data, years] = await Promise.all([
      api('month', { employee, month }),
      api('years', { employee })
    ]);
    if (seq !== S.seq || S.page !== 'sheet') return;
    S.monthData = data;
    S.years = years;
    for (const e of data.entries) remember(employee, e);
    renderSheet(scroll);
  }
  async function goDate(d, scroll = true) {
    if (!/^\d{4}-\d\d-\d\d$/.test(d)) return;
    const month = d.slice(0, 7),
      changed = S.month !== month;
    S.date = d;
    S.expanded = d;
    S.month = month;
    if (changed || !S.monthData) await loadSheet(scroll);
    else renderSheet(scroll);
  }
  function paintSelection(d) {
    S.date = d;
    const j = $('#jump');
    if (j) j.value = d;
    for (const row of all('tr.selected')) row.classList.remove('selected');
    $('[data-row="' + d + '"]')?.classList.add('selected');
  }
  function modal(html) {
    const d = $('#dialog');
    $('#dialog-body').innerHTML = html;
    if (!d.open) d.showModal();
  }
  function editReview() {
    const items = queue.items.filter((i) => i.block || i.retries);
    modal(
      '<h2>Pending edits</h2>' +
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
          .join('')
    );
  }
  async function show(page, scroll = true) {
    S.page = page;
    const seq = ++S.seq;
    for (const b of all('nav button'))
      b.setAttribute('aria-current', b.dataset.page === page ? 'page' : 'false');
    if (page === 'sheet') {
      if (!S.monthData)
        $('#main').innerHTML = '<h1>Timesheet</h1><p role="status">Opening the calendar…</p>';
      await loadSheet(scroll);
      return;
    }
    if (page === 'team') {
      const active = S.people.filter((p) => p.active || hr());
      $('#main').innerHTML =
        '<h1>Team</h1><div class="surface scroll"><table class="simple"><thead><tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Supervisor</th><th scope="col">Mentor</th></tr></thead><tbody>' +
        active
          .map(
            (p) =>
              '<tr><td><button class="textbtn" data-person="' +
              esc(p.id) +
              '">' +
              esc(p.name) +
              '</button>' +
              (p.active ? '' : ' <small>Archived</small>') +
              '</td><td>' +
              esc(p.position) +
              '</td><td>' +
              esc(p.supervisor) +
              '</td><td>' +
              esc(p.mentor) +
              '</td></tr>'
          )
          .join('') +
        '</tbody></table></div>';
      return;
    }
    if (page === 'dashboard') {
      const asOf = S.balanceDate || S.today;
      const data = await api('dashboard', { date: asOf });
      if (seq !== S.seq) return;
      S.balances = data;
      $('#main').innerHTML =
        '<div class="heading"><h1>Leave balances</h1><label>As of <input type="date" id="balance-date" value="' +
        asOf +
        '"></label></div><div class="surface scroll"><table class="simple nums"><thead><tr><th scope="col">Team member</th><th scope="col">Casual Leave · days</th><th scope="col">Care Leave · days</th><th scope="col">Comp-off · days</th><th scope="col">Breakdown</th></tr></thead><tbody>' +
        data
          .map(
            (r) =>
              '<tr><td><button class="textbtn" data-person="' +
              esc(r.person.id) +
              '">' +
              esc(r.person.name) +
              '</button></td>' +
              ['casual', 'care', 'comp']
                .map((k) => '<td class="' + (r[k] < 0 ? 'negative' : '') + '">' + r[k] + '</td>')
                .join('') +
              '<td><button class="textbtn" data-balance="' +
              esc(r.person.id) +
              '" aria-label="Balance details for ' +
              esc(r.person.name) +
              '">Details</button></td></tr>'
          )
          .join('') +
        '</tbody></table></div>';
      return;
    }
    if (page === 'admin') {
      const data = await api('admin');
      if (seq !== S.seq) return;
      S.admin = data;
      renderAdmin();
    }
  }
  function onError(e) {
    announce(e.message || String(e));
  }
  function openPerson(id) {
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
    if (el.id === 'brand') {
      e.preventDefault();
      if (!S.actor) return;
      return S.actor.hasTimesheet ? openPerson(S.actor.id) : show('dashboard');
    }
    if (el.dataset.page)
      return el.dataset.page === 'sheet' ? openPerson(S.actor.id) : show(el.dataset.page);
    if (el.dataset.person) return openPerson(el.dataset.person);
    if (el.dataset.balance) {
      const row = S.balances.find((r) => r.person.id === el.dataset.balance);
      if (!row) return;
      const banks = { casual: 'Casual Leave', care: 'Care Leave', comp: 'Comp-off' };
      return modal(
        '<h2>' +
          esc(row.person.name) +
          '’s leave</h2><p>Financial year through ' +
          esc(longDate(row.asOf, { day: 'numeric', month: 'long', year: 'numeric' })) +
          '</p><div class="scroll"><table class="simple nums"><thead><tr><th scope="col">Days</th><th scope="col">Earned</th><th scope="col">Used</th><th scope="col">Adjusted</th><th scope="col">Available</th></tr></thead><tbody>' +
          Object.entries(banks)
            .map(
              ([k, name]) =>
                '<tr><th scope="row">' +
                name +
                '</th><td>' +
                row.detail[k].earned +
                '</td><td>' +
                row.detail[k].used +
                '</td><td>' +
                row.detail[k].adjusted +
                '</td><td>' +
                row[k] +
                '</td></tr>'
            )
            .join('') +
          '</tbody></table></div><p class="sub">Available comp-off includes unexpired credits carried forward. Outstanding shortfall: ' +
          row.detail.comp.shortfall +
          ' days.</p>'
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
    if (act === 'review') return editReview();
    if (act === 'instructions')
      return modal('<h2>Staff instructions</h2><p class="note">' + esc(S.instructions) + '</p>');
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
    if (!k || !editable()) return;
    let value = el.value;
    if (el.dataset.clock) {
      value = readClock_(value);
      if (value === null || (value === '' && !finished)) {
        clockDraft(d, k, el.value);
        if (finished && value === null) {
          el.setAttribute('aria-invalid', 'true');
          announce('Enter a time with am or pm, for example 9:05 am.');
        }
        return;
      }
      el.removeAttribute('aria-invalid');
      clockDraft(d, k, null);
      if (finished) el.value = displayClock_(value);
    }
    const before = fields(d)[k];
    if (before === value) return;
    paintSelection(d);
    queue.edit(S.employee, d, k, value, before, S.reason);
    const v = fields(d);
    for (const o of all('[data-total="' + d + '"]')) o.textContent = duration(v) || '–';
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
    if (e.target.dataset.field) handleField(e.target);
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    let task;
    if (t.dataset.field) return handleField(t, true);
    if (t.id === 'fy') {
      const month = Number(S.month.slice(5));
      task = goDate(String(Number(t.value) + (month < 4 ? 1 : 0)) + '-' + S.month.slice(5) + '-01');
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
    Promise.resolve(task).catch(onError);
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && t.dataset.field) {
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
    const b = await api('bootstrap');
    Object.assign(S, {
      actor: b.actor,
      people: b.people,
      today: b.today,
      employee: b.actor.id,
      date: b.today,
      expanded: b.today,
      month: b.today.slice(0, 7),
      instructions: b.instructions
    });
    $('#account-name').textContent = b.actor.name;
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
    clockDraftKey = 'rubaroo.clocks.' + b.domain + '.' + b.actor.id;
    try {
      clockDrafts = new Map(JSON.parse(sessionStorage.getItem(clockDraftKey) || '[]'));
    } catch {
      clockDrafts = new Map();
    }
    const prefix = 'rubaroo.drafts.' + b.domain + '.' + b.actor.id + '.',
      key = prefix + tabId;
    queue = new DraftQueue({
      storage,
      key,
      uid,
      send: (a) => api('saveDay', a),
      changed: stateStatus,
      accepted: (i, e, traces) => {
        remember(i.employee, e);
        if (
          S.page === 'sheet' &&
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
          for (const el of all('[data-date="' + i.date + '"][data-field]'))
            if (el !== document.activeElement) {
              const k = el.dataset.field;
              el.value =
                (isClock(k) ? clockDrafts.get(clockKey(i.date, k)) : undefined) ??
                fieldText(k, v[k]) ??
                '';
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
      if (id && b.people.some((p) => p.id === id)) S.employee = id;
      else if (!b.actor.hasTimesheet) return show('dashboard');
      if (d && /^\d{4}-\d\d-\d\d$/.test(d)) {
        S.date = d;
        S.expanded = d;
        S.month = d.slice(0, 7);
      }
      return show('sheet');
    };
    if (window.google?.script?.url)
      google.script.url.getLocation((l) => start(l.parameter || {}).catch(onError));
    else await start(Object.fromEntries(new URLSearchParams(location.search)));
  }
  __ADMIN_CODE__;
  document.addEventListener('click', (event) => {
    if (!event.target.closest('#account-menu')) $('#account-menu').open = false;
  });
  document.addEventListener('keydown', (event) => {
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
