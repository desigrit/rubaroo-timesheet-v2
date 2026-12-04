function af(label, name, value = '', type = 'text', extra = '') {
  return (
    '<label class="field">' +
    esc(label) +
    '<input name="' +
    name +
    '" type="' +
    type +
    '" value="' +
    esc(value) +
    '" ' +
    extra +
    '></label>'
  );
}
function adButton(action, text) {
  return '<button class="primary" data-admin="' + action + '" type="button">' + esc(text) + '</button>';
}
function optionsPeople(people = S.admin.people) {
  return people
    .map(
      (p) =>
        '<option value="' +
        esc(p.id) +
        '">' +
        esc(p.name + (p.active ? '' : ' (archived)')) +
        '</option>'
    )
    .join('');
}
function renderPersonForm(id) {
  const p = S.admin.people.find((p) => p.id === id) || { role: 'staff', active: true, joined: S.today };
  $('#person-form').innerHTML =
    af('Name', 'name', p.name) +
    af('Workspace email', 'email', p.email, 'email') +
    af('Joined', 'joined', p.joined, 'date') +
    af('Position', 'position', p.position) +
    af('Supervisor emails', 'supervisor', p.supervisor) +
    af('Supervisor name', 'supervisorName', p.supervisorName) +
    af('Mentor', 'mentor', p.mentor) +
    af('Birthday', 'birthday', p.birthday, 'date') +
    af('Anniversary', 'anniversary', p.anniversary, 'date') +
    '<label class="field">Access<select name="role" ' +
    (S.actor.role !== 'owner' ? 'disabled' : '') +
    '>' +
    ['staff', 'hr', 'owner']
      .map((r) => '<option' + selected(r, p.role) + '>' + r + '</option>')
      .join('') +
    '</select></label><label class="field">Status<select name="active"><option value="yes"' +
    selected(true, p.active) +
    '>Active</option><option value="no"' +
    selected(false, p.active) +
    '>Archived</option></select></label>' +
    '<label><input type="checkbox" name="hasTimesheet" ' +
    (p.hasTimesheet !== false ? 'checked' : '') +
    '> Include in employee timesheets and leave balances</label>' +
    af('Leaving date', 'ended', p.ended, 'date') +
    adButton('person', 'Apply staff change');
}
function renderAdmin() {
  const a = S.admin,
    s = a.settings,
    v = s.versions.at(-1),
    opts = optionsPeople();
  $('#main').innerHTML =
    '<h1>HR and operations</h1><div class="admin-panels"><details open><summary>Staff and access</summary><label class="field">Staff member<select id="admin-person"><option value="">New staff member</option>' +
    opts +
    '</select></label><div id="person-form" class="adminform"></div></details>' +
    '<details><summary>Leave rules and holidays</summary><div class="adminform" id="policy-form">' +
    af('Effective from', 'from', S.today, 'date') +
    [
      ['Weekend half day (minutes)', 'halfMinutes'],
      ['Weekend full day (minutes)', 'fullMinutes'],
      ['Residential workshop (minutes)', 'residentialMinutes'],
      ['Credit valid for (days)', 'expiryDays'],
      ['Probation (months)', 'probationMonths'],
      ['Care days per year', 'careAnnual'],
      ['Casual days per year', 'casualAnnual']
    ]
      .map(([label, k]) => af(label, k, v[k], 'number', 'min="0"'))
      .join('') +
    '<label class="field wide">Leave types, one code and name per line<textarea name="types">' +
    esc(
      Object.entries(v.types)
        .map(([k, n]) => k + ' = ' + n)
        .join('\n')
    ) +
    '</textarea></label><label class="field wide">Holidays, one date and name per line<textarea name="holidays">' +
    esc(
      Object.entries(s.holidays)
        .map(([k, n]) => k + ' = ' + n)
        .join('\n')
    ) +
    '</textarea></label><label class="field wide">Staff instructions<textarea name="instructions">' +
    esc(s.instructions || '') +
    '</textarea></label>' +
    af('Reason', 'reason') +
    button('preview', 'Preview a Saturday') +
    adButton('policy', 'Apply dated rule') +
    '<output id="policy-preview" class="wide"></output></div></details>' +
    '<details><summary>Balance corrections</summary><div id="finance-form" class="adminform"><label class="field">Employee<select name="employee">' +
    optionsPeople(a.people.filter((p) => p.hasTimesheet !== false)) +
    '</select></label>' +
    af('Date', 'date', S.today, 'date') +
    '<label class="field">Correction<select name="kind"><option value="adjustment">Adjust a balance</option><option value="earning">Correct comp-off earned on this date</option><option value="usePlan">Correct credits used</option><option value="settlePlan">Correct shortfall settlement</option></select></label><label class="field">Balance<select name="bank"><option value="comp">Comp-off</option><option value="care">Care Leave</option><option value="casual">Casual Leave</option></select></label>' +
    af('Adjustment in days', 'days', 0.5, 'number', 'step="0.5"') +
    '<label class="field wide">Credit or booking ID and days, one per line<textarea name="plan" placeholder="2026-04-04 = 0.5"></textarea></label><label><input type="checkbox" name="automatic"> Restore automatic allocation</label>' +
    af('Reason', 'reason') +
    adButton('inspect-ledger', 'View credits and bookings') +
    adButton('finance', 'Apply correction') +
    '<div class="wide" id="ledger-result"></div></div></details>' +
    '<details><summary>Email delivery</summary><div class="admin-table" role="region" aria-label="Email delivery records" tabindex="0"><table class="simple"><thead><tr><th scope="col">Email</th><th scope="col">Staff member</th><th scope="col">State</th><th scope="col">Action</th></tr></thead><tbody>' +
    a.mail
      .map(
        (m) =>
          '<tr><td>' +
          esc(m.kind) +
          '</td><td>' +
          esc(a.people.find((p) => p.id === m.employee)?.name || m.employee) +
          '</td><td>' +
          esc(m.state) +
          '</td><td>' +
          (['failed', 'uncertain'].includes(m.state)
            ? '<button data-admin="retry" data-id="' +
              esc(m.id) +
              '" data-uncertain="' +
              (m.state === 'uncertain') +
              '">Review delivery</button>'
            : '') +
          '</td></tr>'
      )
      .join('') +
    '</tbody></table></div></details>' +
    '<details><summary>Correction history</summary><button data-admin="history">Show recent changes</button><div id="history"></div></details><details><summary>Nightly backup</summary><p>' +
    esc(
      a.backup?.completed
        ? 'Last completed backup: ' + indiaTimestamp_(a.backup.completed)
        : 'The first backup has not completed.'
    ) +
    '</p></details><details><summary>Original workbook values</summary><button data-admin="source-index">Browse workbook</button><div id="source-view"></div></details></div>';
  renderPersonForm('');
  financeFields();
}
function financeFields() {
  const form = $('#finance-form'),
    kind = form.querySelector('[name=kind]').value,
    amount = kind === 'adjustment' || kind === 'earning';
  for (const [name, show] of [
    ['bank', kind === 'adjustment'],
    ['days', amount],
    ['plan', !amount],
    ['automatic', !amount]
  ])
    form.querySelector('[name=' + name + ']').closest('label').hidden = !show;
  const days = form.querySelector('[name=days]');
  days.parentNode.firstChild.textContent =
    kind === 'earning' ? 'Total earned on this date (days)' : 'Adjustment in days';
  if (kind === 'earning') {
    days.min = 0;
    days.max = 1;
  } else {
    days.removeAttribute('min');
    days.removeAttribute('max');
  }
}
async function openSourceWorkbooks() {
  S.sourceBooks = await api('sourceWorkbooks');
  const view = $('#source-view');
  if (!view) return;
  if (!S.sourceBooks.length) {
    view.textContent = 'No workbook transfer has completed.';
    return;
  }
  const options = S.sourceBooks
    .flatMap((book, b) =>
      book.tabs.map(
        (tab, t) =>
          '<option value="' +
          b +
          ':' +
          t +
          '"' +
          (b === 0 && tab.title === 'Dashboard' ? ' selected' : '') +
          '>' +
          esc(tab.workbook + ' / ' + tab.title) +
          '</option>'
      )
    )
    .join('');
  const issues = S.sourceBooks[0].issues;
  view.innerHTML =
    (issues.length
      ? '<h3>Source row notes</h3><ul>' +
        issues
          .map(
            (i) =>
              '<li>' +
              esc(
                i.name +
                  ' · ' +
                  (i.tab || 'Employees') +
                  (i.row ? ' row ' + i.row : '') +
                  ' · ' +
                  i.reason +
                  (i.earned
                    ? ' Recorded comp-off: ' + i.earned + ' day' + (i.earned === 1 ? '' : 's') + '.'
                    : '')
              ) +
              '</li>'
          )
          .join('') +
        '</ul>'
      : '') +
    '<label class="field">Source tab<select id="source-tab">' +
    options +
    '</select></label><div id="source-rows"></div>';
  $('#source-tab').addEventListener('change', () => showSourcePage(0).catch(onError));
  await showSourcePage(0);
}
async function showSourcePage(page) {
  const select = $('#source-tab'),
    selected = select.value;
  const [bookIndex, tabIndex] = selected.split(':').map(Number),
    book = S.sourceBooks[bookIndex],
    tab = book.tabs[tabIndex];
  const serial = (S.sourceRequest || 0) + 1;
  S.sourceRequest = serial;
  const result = await api('sourcePage', { batch: book.batch, tab: tabIndex, page });
  if (!select.isConnected || select.value !== selected || S.sourceRequest !== serial) return;
  const pane = $('#source-rows');
  if (!result.rows.length) {
    pane.textContent = 'This tab contains no values.';
    return;
  }
  const columnName = (i) => {
    let label = '';
    for (let n = i + 1; n; n = Math.floor((n - 1) / 26))
      label = String.fromCharCode(65 + ((n - 1) % 26)) + label;
    return label;
  };
  const headers = Array.from(
    { length: tab.columns },
    (_, i) => '<th scope="col">' + columnName(i) + '</th>'
  ).join('');
  const rows = result.rows
    .map(
      (r, i) =>
        '<tr><th scope="row">' +
        (result.start + i) +
        '</th>' +
        Array.from({ length: tab.columns }, (_, j) => {
          const c = r[j];
          return (
            '<td' +
            (c?.formula || c?.note
              ? ' title="' + esc([c.formula, c.note].filter(Boolean).join('\n')) + '"'
              : '') +
            '>' +
            esc(c?.d ?? c?.v ?? '') +
            '</td>'
          );
        }).join('') +
        '</tr>'
    )
    .join('');
  pane.innerHTML =
    '<div class="bar"><button data-admin="source-page" data-number="' +
    (page - 1) +
    '"' +
    (page === 0 ? ' disabled' : '') +
    '>Previous rows</button><span>Rows ' +
    result.start +
    ' to ' +
    (result.start + result.rows.length - 1) +
    ' of ' +
    tab.rows +
    '</span><button data-admin="source-page" data-number="' +
    (page + 1) +
    '"' +
    (page + 1 >= tab.pages ? ' disabled' : '') +
    '>Next rows</button></div><div class="source-scroll" role="region" aria-label="Original workbook rows" tabindex="0"><table class="simple"><thead><tr><th scope="col">Row</th>' +
    headers +
    '</tr></thead><tbody>' +
    rows +
    '</tbody></table></div>';
}
document.addEventListener('change', (e) => {
  if (e.target.matches('#finance-form [name=kind]')) financeFields();
});
function formValues(id) {
  const out = {};
  for (const el of all('[name]', $(id))) out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  return out;
}
function pairs(text) {
  const result = {};
  for (const row of String(text)
    .split('\n')
    .map((v) => v.trim())
    .filter(Boolean)) {
    const i = row.indexOf('=');
    if (i < 1) throw new Error('Use one key = value per line.');
    const k = row.slice(0, i).trim();
    if (['__proto__', 'prototype', 'constructor'].includes(k) || Object.hasOwn(result, k))
      throw new Error('Use a unique code on each line.');
    result[k] = row.slice(i + 1).trim();
  }
  return result;
}
function policyPreview() {
  const f = formValues('#policy-form'),
    half = Number(f.halfMinutes),
    full = Number(f.fullMinutes);
  $('#policy-preview').textContent = [180, 210, 240]
    .map(
      (n) =>
        Math.floor(n / 60) +
        'h ' +
        (n % 60) +
        'm earns ' +
        (n >= full ? 1 : n >= half ? 0.5 : 0) +
        ' day'
    )
    .join(' · ');
}
async function adminClick(el) {
  if (el.disabled) return;
  el.disabled = true;
  try {
    const action = el.dataset.admin;
    if (action === 'source-index') {
      await openSourceWorkbooks();
      return;
    }
    if (action === 'source-page') {
      await showSourcePage(Number(el.dataset.number));
      return;
    }
    if (action === 'person') {
      const id = $('#admin-person').value,
        old = S.admin.people.find((p) => p.id === id),
        f = formValues('#person-form');
      await api('person', {
        request: uid(),
        base: old?.revision || 0,
        person: { ...f, id, active: f.active === 'yes' }
      });
      S.people = (await api('bootstrap')).people;
    } else if (action === 'policy') {
      const f = formValues('#policy-form'),
        v = { from: f.from, types: pairs(f.types) };
      for (const k of [
        'halfMinutes',
        'fullMinutes',
        'residentialMinutes',
        'expiryDays',
        'probationMonths',
        'careAnnual',
        'casualAnnual'
      ])
        v[k] = Number(f[k]);
      await api('policy', {
        request: uid(),
        base: S.admin.settings.revision || 0,
        version: v,
        holidays: pairs(f.holidays),
        instructions: f.instructions,
        reason: f.reason
      });
    } else if (action === 'inspect-ledger') {
      const f = formValues('#finance-form'),
        r = await api('ledger', { employee: f.employee, date: f.date });
      const list = (title, rows) =>
        '<h3>' +
        title +
        '</h3>' +
        (rows.length
          ? rows
              .map(
                (x) =>
                  '<p>' +
                  esc(indiaDate_(x.id)) +
                  ' · ' +
                  x.left / 2 +
                  ' day' +
                  (x.expires ? ' · expires ' + esc(indiaDate_(x.expires)) : '') +
                  '</p>'
              )
              .join('')
          : '<p>None</p>');
      $('#ledger-result').innerHTML =
        list('Available credits', r.available) +
        list('Outstanding bookings', r.outstanding) +
        '<h3>Recorded allocations</h3>' +
        Object.entries(r.traces)
          .filter(([, v]) => v.allocations.length || v.settlements.length)
          .map(
            ([id, t]) =>
              '<p>' +
              esc(indiaDate_(id)) +
              ' · ' +
              esc(
                t.allocations
                  .concat(t.settlements)
                  .map((x) => indiaDate_(x.id) + ' (' + x.units / 2 + ' day)')
                  .join(', ')
              ) +
              '</p>'
          )
          .join('');
      return;
    } else if (action === 'finance') {
      const f = formValues('#finance-form'),
        plan =
          ['adjustment', 'earning'].includes(f.kind) || f.automatic
            ? null
            : Object.entries(pairs(f.plan)).map(([id, n]) => ({ id, units: Number(n) * 2 }));
      await api('finance', {
        request: uid(),
        employee: f.employee,
        date: f.date,
        kind: f.kind,
        bank: f.bank,
        units: Number(f.days) * 2,
        reason: f.reason,
        plan
      });
    } else if (action === 'history') {
      const items = await api('history');
      $('#history').innerHTML =
        '<div class="admin-table" role="region" aria-label="Correction history records" tabindex="0"><table class="simple"><thead><tr><th scope="col">When (IST)</th><th scope="col">Who</th><th scope="col">Change</th><th scope="col">Reason</th></tr></thead><tbody>' +
        items
          .map(
            (i) =>
              '<tr><td>' +
              esc(indiaTimestamp_(i.at)) +
              '</td><td>' +
              esc(S.admin.people.find((p) => p.id === i.actor)?.name || i.actor) +
              '</td><td>' +
              esc(i.kind) +
              ' ' +
              esc(indiaDate_(i.date)) +
              ' ' +
              esc((i.changes || []).map((c) => c.field).join(', ')) +
              historyDetail(i) +
              '</td><td>' +
              esc(i.reason) +
              '</td></tr>'
          )
          .join('') +
        '</tbody></table></div>';
      return;
    } else if (action === 'retry') {
      const uncertain = el.dataset.uncertain === 'true';
      if (uncertain) {
        modal(
          'Check sent mail',
          '<p>Delivery was interrupted. Check the sender’s Sent mail before retrying this notice.</p><button data-admin="retry-checked" data-id="' +
            esc(el.dataset.id) +
            '">I checked. Retry this notice</button>',
          el
        );
        return;
      }
      await api('retryMail', { id: el.dataset.id });
    } else if (action === 'retry-checked') {
      await api('retryMail', { id: el.dataset.id, checked: true });
      $('#dialog').close();
    }
    announce('Change recorded');
    await show('admin', false);
  } finally {
    el.disabled = false;
  }
}
function historyDetail(item) {
  const trace = (t) =>
    !t
      ? 'No record'
      : [
          t.earned / 2 + ' earned',
          t.used / 2 + ' used',
          t.shortfall / 2 + ' uncovered',
          ...t.allocations.map((x) => x.units / 2 + ' from ' + indiaDate_(x.id)),
          ...t.settlements.map((x) => x.units / 2 + ' settled ' + indiaDate_(x.id))
        ].join(' · ');
  const daily = (item.changes || []).map(
    (c) =>
      '<p><b>' +
      esc(c.field) +
      '</b><br>Before: ' +
      esc(fieldText(c.field, c.before) || 'Empty') +
      '<br>After: ' +
      esc(fieldText(c.field, c.after) || 'Empty') +
      '</p>'
  );
  const ledger = (item.ledgerChanges || []).map(
    (c) =>
      '<p><b>' +
      esc(c.id) +
      '</b><br>Before: ' +
      esc(trace(c.before)) +
      '<br>After: ' +
      esc(trace(c.after)) +
      '</p>'
  );
  return daily.length || ledger.length
    ? '<details><summary>View change</summary>' + daily.concat(ledger).join('') + '</details>'
    : '';
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-action=preview]')) {
    try {
      policyPreview();
    } catch (error) {
      onError(error);
    }
  }
});
