function hrDate(name, value = '', extra = '') {
  return `<span class="date-picker hr-date"><input type="date" name="${name}" value="${esc(value)}" ${extra}><time aria-hidden="true">${value ? esc(longDate(value)) : 'Choose date'}</time></span>`;
}
function af(label, name, value = '', type = 'text', extra = '') {
  if (type === 'date') return `<label class="field">${esc(label)}${hrDate(name, value, extra)}</label>`;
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
  const options = (list) =>
    list.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  const inactive = people.filter((p) => !p.active);
  return (
    options(people.filter((p) => p.active)) +
    (inactive.length ? '<optgroup label="Inactive">' + options(inactive) + '</optgroup>' : '')
  );
}
function renderPersonForm(id) {
  const p = S.admin.people.find((p) => p.id === id) || {
    role: 'staff',
    active: true,
    employmentType: 'probation',
    joined: S.today
  };
  const membership =
    '<label class="field">Employee type<select name="employmentType">' +
    ['active', 'probation', 'inactive']
      .map(
        (t) =>
          '<option value="' +
          t +
          '"' +
          selected(t, p.employmentType) +
          '>' +
          t[0].toUpperCase() +
          t.slice(1) +
          '</option>'
      )
      .join('') +
    '</select></label>';
  const role =
    '<label class="field">Access role<select name="role" aria-describedby="role-description" ' +
    (S.actor.role !== 'owner' && ['hr', 'owner'].includes(p.role) ? 'disabled' : '') +
    '>' +
    ['staff', 'intern', 'volunteer', 'consultant', 'hr', 'owner']
      .filter((r) => S.actor.role === 'owner' || r === p.role || !['hr', 'owner'].includes(r))
      .map(
        (r) =>
          '<option value="' +
          r +
          '"' +
          selected(r, p.role) +
          '>' +
          {
            staff: 'Staff',
            intern: 'Intern',
            volunteer: 'Volunteer',
            consultant: 'Consultant',
            hr: 'HR',
            owner: 'Owner'
          }[r] +
          '</option>'
      )
      .join('') +
    '</select></label>';
  const groups = [
    [
      'Profile',
      af('Name', 'name', p.name, 'text', 'required maxlength="100"') +
        af('Workspace email', 'email', p.email, 'email', 'required') +
        af('Birthday', 'birthday', p.birthday, 'date') +
        af('Anniversary', 'anniversary', p.anniversary, 'date')
    ],
    [
      'Employment',
      af('Position', 'position', p.position) +
        membership +
        af('Joined', 'joined', p.joined, 'date', 'required') +
        af('First day after probation', 'probationEnd', p.casualFrom || '', 'date') +
        af('Leaving date', 'ended', p.ended, 'date')
    ],
    [
      'Reporting',
      af('Supervisor name', 'supervisorName', p.supervisorName) +
        af('Supervisor emails', 'supervisor', p.supervisor) +
        af('Mentor', 'mentor', p.mentor)
    ],
    [
      'Access',
      role +
        '<label class="staff-inclusion"><input type="checkbox" name="hasTimesheet" ' +
        (p.hasTimesheet !== false ? 'checked' : '') +
        '><span>Include in employee timesheets</span></label><p class="sub" id="role-description" aria-live="polite" hidden></p>'
    ]
  ];
  const form = $('#person-form');
  S.hrPerson = id;
  form.innerHTML =
    groups
      .map(
        ([title, fields]) =>
          `<fieldset class="staff-group"><legend>${title}</legend><div class="staff-fields">${fields}</div></fieldset>`
      )
      .join('') +
    `<div class="staff-form-actions"><button class="primary" type="submit">${id ? 'Save staff changes' : 'Add staff member'}</button></div>`;
  form.onsubmit = (event) => {
    event.preventDefault();
    adminClick(form.querySelector('button[type="submit"]'), 'person').catch(onError);
  };
  personDates();
}
function personDates() {
  const role = $('#person-form [name=role]').value;
  const limited = ['intern', 'volunteer', 'consultant'].includes(role);
  const membership = $('#person-form [name=employmentType]');
  const probation = membership.querySelector('[value=probation]');
  probation.disabled = probation.hidden = limited;
  if (limited && membership.value === 'probation') membership.value = 'active';
  const type = membership.value;
  const description = $('#role-description');
  description.hidden = !limited;
  description.textContent = !limited
    ? ''
    : role === 'intern'
      ? 'Own timesheet and personal Dashboard only. Probation leave rules and comp-off apply throughout the internship.'
      : 'Own timesheet only. Volunteers and consultants record hours and activities without leave or comp-off.';
  for (const [name, visible] of [
    ['probationEnd', type === 'probation'],
    ['ended', type === 'inactive']
  ]) {
    const input = $('#person-form [name=' + name + ']');
    input.disabled = !visible;
    input.closest('label').hidden = !visible;
  }
}
const hrGroups = [
  [
    'People',
    [
      ['staff', 'Staff and access'],
      ['permissions', 'Permissions Guide'],
      ['finance', 'Balance corrections']
    ]
  ],
  [
    'Calendar',
    [
      ['year', 'Financial year'],
      ['leave-calendar', 'HR Leave calendar'],
      ['rules', 'Leave rules']
    ]
  ],
  [
    'Operations',
    [
      ['mail', 'Email delivery'],
      ['history', 'Correction history'],
      ['backup', 'Backup and restore']
    ]
  ]
];
function permissionsGuide() {
  const headings = ['Permission', 'Full-Time', 'Probation', 'Intern', 'Volunteer', 'Consultant'];
  const rows = [
    ['View and edit own timesheet', 'Yes', 'Yes', 'Yes', 'Yes', 'Yes'],
    ['View Team directory', 'Yes', 'Yes', 'Yes', 'Yes', 'Yes'],
    ['Open others’ timesheets', 'Yes', 'Yes', 'No', 'No', 'No'],
    ['Dashboard', 'Everyone', 'Everyone', 'Own row only', 'Hidden', 'Hidden'],
    ['Care Leave', 'Yes', 'Yes', 'Yes', 'No', 'No'],
    ['Comp-off', 'Yes', 'Yes', 'Yes', 'No', 'No'],
    ['Casual Leave', 'Yes', 'No', 'No', 'No', 'No']
  ];
  const header = headings.map((label) => `<th scope="col">${label}</th>`).join('');
  const body = rows
    .map(([permission, ...values]) => {
      const cells = values
        .map(
          (value) =>
            `<td${value === 'No' || value === 'Hidden' ? ' class="unavailable"' : ''}>${value}</td>`
        )
        .join('');
      return `<tr><th scope="row">${permission}</th>${cells}</tr>`;
    })
    .join('');
  return `<p class="sub permissions-hint">Scroll across to compare all five roles.</p>
  <div class="permissions-guide" role="region" aria-label="Compare employee permissions" tabindex="0">
    <table class="simple" aria-labelledby="hr-title-permissions">
      <thead><tr>${header}</tr></thead>
      <tbody>${body}</tbody>
    </table>
  </div>`;
}
const fyLabel = (year) => 'FY ' + year + '–' + String(year + 1).slice(-2);
function setYearReminder(reminder) {
  S.yearReminder = reminder;
  const banner = $('#year-reminder');
  banner.hidden = !reminder || !hr();
  if (banner.hidden) {
    banner.replaceChildren();
    return;
  }
  const { year, opened } = reminder;
  banner.innerHTML = `<div class="year-notice"><span class="notice-date" aria-hidden="true"><span>APR</span><b>01</b></span><div class="notice-copy"><strong>${opened ? fyLabel(year) + ' is open' : 'Prepare ' + fyLabel(year)}</strong><p>${opened ? 'The calendar opened with your existing leave rules. Review the holidays for this year.' : 'The calendar opens on 1 April with your existing leave rules and any holidays already entered.'}</p></div><button type="button" class="primary" data-action="review-fy">Review financial year</button></div>`;
}
function selectHrSection(id, focus = false) {
  S.hrSection = id;
  for (const panel of all('.hr-panel')) panel.hidden = panel.id !== 'hr-' + id;
  for (const b of all('[data-hr-section]'))
    b.setAttribute('aria-current', b.dataset.hrSection === id ? 'true' : 'false');
  $('#hr-sections').value = id;
  syncReminderAction();
  if (focus) $('#hr-' + id + ' h2')?.focus();
}
function holidayRow(date = '', name = '') {
  const dateControl = hrDate(
    'holiday-date',
    date,
    `min="${S.hrYear}-04-01" max="${S.hrYear + 1}-03-31" required`
  );
  return `<div class="holiday-row"><label class="field">Date${dateControl}</label><label class="field">Holiday name<input name="holiday-name" maxlength="100" required value="${esc(name)}" placeholder="Holiday name"></label><button type="button" data-admin="remove-holiday" aria-label="Remove ${esc(name || 'holiday')}" title="Remove holiday">×</button></div>`;
}
function readHolidayRows() {
  return all('.holiday-row').map((row) => ({
    date: $('[name=holiday-date]', row).value,
    name: $('[name=holiday-name]', row).value
  }));
}
function leaveTypeRow(code = '', name = '') {
  const bank = ['casual', 'care', 'comp'].includes(code);
  return `<div class="leave-type-row" data-type-code="${esc(code)}"><label class="field">Leave name<input name="leave-name" required maxlength="70" value="${esc(name)}" placeholder="Leave name"></label>${bank ? '<span class="tracked-type">Tracked balance</span>' : '<button type="button" data-admin="remove-type" aria-label="Remove ' + esc(name || 'leave type') + '" title="Remove leave type">×</button>'}</div>`;
}
function readLeaveTypes() {
  const rows = all('.leave-type-row');
  const names = new Set(),
    codes = new Set(rows.map((r) => r.dataset.typeCode).filter(Boolean));
  const pairs = [];
  for (const row of rows) {
    const input = row.querySelector('input'),
      name = input.value.trim(),
      folded = name.toLocaleLowerCase('en-IN');
    if (!name || names.has(folded)) {
      input.focus();
      throw Error(name ? 'Give each leave type a different name.' : 'Enter a leave name.');
    }
    names.add(folded);
    let code = row.dataset.typeCode;
    if (!code) {
      const base = (
        folded
          .normalize('NFKD')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .replace(/^[^a-z]+/, '') || 'leave'
      ).slice(0, 26);
      code = base;
      for (let n = 2; codes.has(code) || ['prototype', 'constructor'].includes(code); n++)
        code = base + '-' + n;
      codes.add(code);
    }
    pairs.push([code, name]);
  }
  return Object.fromEntries(pairs);
}
function syncReminderAction() {
  const action = $('#year-reminder [data-action=review-fy]');
  if (action)
    action.hidden = S.page === 'admin' && S.hrSection === 'year' && S.hrYear === S.yearReminder?.year;
}
function switchHrYear(year) {
  if (S.hrYear !== year && $('#year-form') && S.hrYear) {
    if (!S.holidayDrafts) S.holidayDrafts = {};
    S.holidayDrafts[S.hrYear] = readHolidayRows();
  }
  S.hrYear = year;
  renderYearForm();
}
function renderYearForm() {
  const current = fiscal(S.today);
  const fy = S.hrYear || S.yearReminder?.year || current;
  S.hrYear = fy;
  const settings = S.admin.settings;
  const saved = Object.entries(settings.holidays)
    .filter(([date]) => fiscal(date) === fy)
    .sort(([a], [b]) => a.localeCompare(b));
  const decision = settings.financialYears?.[fy]?.state;
  const rows = S.holidayDrafts?.[fy]?.map((r) => [r.date, r.name]) || saved;
  syncReminderAction();
  const state =
    decision === 'confirmed' ? 'Holidays reviewed' : fy <= current ? 'Calendar open' : 'Awaiting review';
  $('#year-form').innerHTML =
    `<div class="year-identity"><label class="field">Calendar<select id="hr-year-select">${[current, current + 1].map((y) => '<option value="' + y + '"' + selected(y, fy) + '>' + fyLabel(y) + '</option>').join('')}</select></label><span class="year-state" data-state="${decision === 'confirmed' ? 'confirmed' : fy <= current ? 'open' : 'pending'}">${state}</span></div><p class="year-period">1 April ${fy} to 31 March ${fy + 1}</p><div class="year-holidays"><h3>Holidays</h3><p>Enter the dates Rubaroo will observe this year. You can add more later.</p><div id="holiday-rows">${rows.map(([d, n]) => holidayRow(d, n)).join('')}</div><p id="no-holidays" ${rows.length ? 'hidden' : ''}>No holidays entered for this year.</p><button type="button" data-admin="add-holiday">Add holiday</button></div><div class="hr-footer"><button type="button" data-admin="confirm-year" class="primary">${decision === 'confirmed' ? 'Update holidays' : 'Confirm financial year'}</button></div>`;
}
function renderAdmin() {
  const a = S.admin,
    s = a.settings,
    v = s.versions.at(-1),
    opts = optionsPeople();
  const panels = {
    staff:
      '<label class="field">Staff member<select id="admin-person" aria-label="Staff member"><option value="">New staff member</option>' +
      opts +
      '</select></label><form id="person-form" class="person-workspace" aria-label="Staff details"></form>',
    permissions: permissionsGuide(),
    year: '<div id="year-form"></div>',
    'leave-calendar':
      '<p class="sub">Staff can add their recorded leave to this shared Google Calendar. Give the People Team permission to make changes to events.</p>' +
      af('Google Calendar ID', 'leaveCalendar', a.leaveCalendar) +
      adButton('calendar-settings', 'Save calendar'),
    rules:
      '<div class="adminform" id="policy-form">' +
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
      '<section class="wide leave-types" aria-labelledby="leave-types-title"><h3 id="leave-types-title">Leave types</h3><div id="leave-types-rows">' +
      Object.entries(v.types)
        .map(([code, name]) => leaveTypeRow(code, name))
        .join('') +
      '</div><button type="button" data-admin="add-type">Add leave type</button></section><label class="field wide">Staff instructions<textarea name="instructions">' +
      esc(s.instructions || '') +
      '</textarea></label>' +
      af('Reason', 'reason') +
      button('preview', 'Preview a Saturday') +
      adButton('policy', 'Apply dated rule') +
      '<output id="policy-preview" class="wide"></output></div>',
    finance:
      '<div id="finance-form" class="adminform"><label class="field">Employee<select name="employee">' +
      optionsPeople(a.people.filter((p) => p.hasTimesheet !== false && p.leaveEligible)) +
      '</select></label>' +
      af('Date', 'date', S.today, 'date') +
      '<label class="field">Correction<select name="kind"><option value="adjustment">Adjust a balance</option><option value="earning">Correct comp-off earned on this date</option><option value="usePlan">Correct credits used</option><option value="settlePlan">Correct shortfall settlement</option></select></label><label class="field">Balance<select name="bank"><option value="comp">Comp-off</option><option value="care">Care Leave</option><option value="casual">Casual Leave</option></select></label>' +
      af('Adjustment in days', 'days', 0.5, 'number', 'step="0.5"') +
      '<label class="field wide">Credit or booking ID and days, one per line<textarea name="plan" placeholder="2026-04-04 = 0.5"></textarea></label><label><input type="checkbox" name="automatic"> Restore automatic allocation</label>' +
      af('Reason', 'reason') +
      '<button type="button" data-admin="inspect-ledger">View credits and bookings</button>' +
      adButton('finance', 'Apply correction') +
      '<div class="wide" id="ledger-result"></div></div>',
    mail: emailWorkspace(),
    history: '<button data-admin="history">Show recent changes</button><div id="history"></div>',
    backup:
      '<p>' +
      esc(
        a.backup?.completed
          ? 'Last completed backup: ' + indiaTimestamp_(a.backup.completed)
          : 'The first backup has not completed.'
      ) +
      '</p><div class="backup-actions"><button type="button" data-admin="backup-list">View backups</button><button type="button" data-admin="backup-restore">Restore backup</button>' +
      (a.backupUrl
        ? '<a href="' +
          esc(a.backupUrl) +
          '" target="_blank" rel="noopener">Open backup folder in Drive</a>'
        : '') +
      '</div>'
  };
  const links = hrGroups
    .map(
      ([group, items]) =>
        `<div class="hr-group"><p>${group}</p>${items.map(([id, label]) => `<button type="button" data-hr-section="${id}" aria-controls="hr-${id}">${label}</button>`).join('')}</div>`
    )
    .join('');
  const options = hrGroups
    .map(
      ([group, items]) =>
        `<optgroup label="${group}">${items.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</optgroup>`
    )
    .join('');
  const content = hrGroups
    .flatMap(([, items]) => items)
    .map(
      ([id, label]) =>
        `<section hidden class="hr-panel" id="hr-${id}" aria-labelledby="hr-title-${id}"><h2 tabindex="-1" id="hr-title-${id}">${label}</h2>${panels[id]}</section>`
    )
    .join('');
  $('#main').innerHTML =
    `<div class="hr-page"><h1>HR and operations</h1><div class="hr-layout"><aside class="hr-sidebar" aria-label="HR sections">${links}</aside><div class="field hr-mobile-switch"><label for="hr-sections">HR section</label><select id="hr-sections">${options}</select></div><div class="hr-content">${content}</div></div></div>`;
  S.mailHistory = a.mail.slice(0, 30);
  S.mailCursor = a.mail.length > 30 ? { created: a.mail[29].date, id: a.mail[29].id } : null;
  emailTab(S.mailTab || 'send');
  const chosen = a.people.some((p) => p.id === S.hrPerson) ? S.hrPerson : '';
  $('#admin-person').value = chosen;
  renderPersonForm(chosen);
  financeFields();
  renderYearForm();
  selectHrSection(S.hrSection || 'staff');
}
function financeFields() {
  const form = $('#finance-form'),
    kind = form.querySelector('[name=kind]').value,
    amount = kind === 'adjustment' || kind === 'earning';
  const employee = S.admin.people.find((p) => p.id === form.querySelector('[name=employee]').value);
  const bank = form.querySelector('[name=bank]');
  const casual = bank.querySelector('[value=casual]');
  casual.disabled = employee?.role === 'intern';
  if (casual.disabled && bank.value === 'casual') bank.value = 'care';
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
document.addEventListener('change', (e) => {
  if (e.target.matches('#person-form [name=employmentType], #person-form [name=role]')) personDates();
  if (e.target.matches('#finance-form [name=kind], #finance-form [name=employee]')) financeFields();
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
async function adminClick(el, action = el.dataset.admin) {
  if (el.disabled) return;
  el.disabled = true;
  try {
    if (action === 'calendar-settings') {
      const calendar = $('#hr-leave-calendar [name=leaveCalendar]').value;
      const result = await api('setLeaveCalendar', { calendar, base: S.admin.leaveCalendar });
      S.admin.leaveCalendar = result.calendar;
      announce('HR Leave calendar saved');
      return;
    }
    if (action.startsWith('mail-')) return await emailCommand(action, el);
    if (action.startsWith('backup-')) return await backupAction(action, el);
    if (action === 'add-type') {
      const list = $('#leave-types-rows');
      list.insertAdjacentHTML('beforeend', leaveTypeRow());
      list.lastElementChild.querySelector('input').focus();
      return;
    }
    if (action === 'remove-type') {
      const row = el.closest('.leave-type-row'),
        next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      (next?.querySelector('input') || $('[data-admin=add-type]')).focus();
      return;
    }
    if (action === 'add-holiday') {
      $('#holiday-rows').insertAdjacentHTML('beforeend', holidayRow());
      $('#no-holidays').hidden = true;
      $('#holiday-rows').lastElementChild.querySelector('input').focus();
      return;
    }
    if (action === 'remove-holiday') {
      const row = el.closest('.holiday-row');
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      $('#no-holidays').hidden = !!$('#holiday-rows').children.length;
      (next?.querySelector('input') || $('[data-admin=add-holiday]')).focus();
      return;
    }
    if (action === 'confirm-year') {
      for (const input of all('#holiday-rows input')) if (!input.reportValidity()) return;
      const holidays = readHolidayRows();
      await api('financialYear', {
        year: S.hrYear,
        base: S.admin.settings.revision || 0,
        holidays,
        request: uid()
      });
      invalidateMonths();
      announce('Financial year updated');
      return await show('admin', false);
    }
    if (action === 'person') {
      const id = $('#admin-person').value,
        old = S.admin.people.find((p) => p.id === id),
        f = formValues('#person-form');
      const saved = await api('person', {
        request: uid(),
        base: old?.revision || 0,
        person: { ...f, id }
      });
      S.hrPerson = saved.id;
      invalidateMonths(saved.id);
      S.people = (await api('bootstrap')).people;
    } else if (action === 'policy') {
      const f = formValues('#policy-form'),
        v = { from: f.from, types: readLeaveTypes() };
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
        expiredCreditList(
          r.expired.map((c) => ({ date: c.date, expiredOn: c.expiredOn, days: c.left / 2 }))
        ) +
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
    invalidateMonths();
    if (action === 'policy') {
      const fresh = await api('bootstrap');
      S.rules = fresh.rules;
      S.instructions = fresh.instructions;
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
