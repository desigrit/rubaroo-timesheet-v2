const mailKinds = {
  monthly: 'Leave summary',
  welcome: 'Welcome email',
  annual: 'New financial year',
  shortfall: 'Comp-off shortfall'
};
function emailRecipients(kind) {
  return S.admin.people.filter(
    (p) => p.active && p.hasTimesheet !== false && (kind !== 'monthly' || p.leaveEligible)
  );
}
function recipientOptions(staff) {
  return staff
    .map(
      (p) =>
        `<label class="recipient-option"><input type="checkbox" name="recipient" value="${esc(p.id)}"><span>${esc(p.name)}</span></label>`
    )
    .join('');
}
function emailWorkspace() {
  const staff = emailRecipients('monthly');
  const config = S.admin.emailSettings;
  const recipients = recipientOptions(staff);
  const kindOptions = ['monthly', 'welcome', 'annual']
    .map((k) => `<option value="${k}">${mailKinds[k]}</option>`)
    .join('');
  const send = `<div class="mail-compose"><label class="field">Email<select id="mail-kind">${kindOptions}</select></label>
    <fieldset class="recipient-field"><legend>Recipients</legend><details id="recipient-picker"><summary aria-label="Choose recipients">${uiIcon('team')}<span id="recipient-summary">Choose recipients</span></summary>
    <div class="recipient-menu"><label class="field"><span class="sr-only">Find staff</span><input id="recipient-search" type="search" placeholder="Find staff" autocomplete="off"></label>
    <label class="recipient-option recipient-all"><input type="checkbox" id="recipient-all"><span>All staff (${staff.length})</span></label>
    <div id="mail-recipients">${recipients}</div><p id="recipient-empty" hidden>No matching staff.</p>
    <button type="button" class="textbtn" data-recipient-done>Done</button></div></details>
    <div id="recipient-chips" aria-label="Selected recipients"></div></fieldset>
    <button type="button" class="primary" data-admin="mail-review">Review email</button></div>`;
  const schedules = ['welcome', 'monthly', 'annual']
    .map((k) => {
      const v = config[k],
        id = 'schedule-' + k;
      const when =
        k === 'welcome'
          ? `<label class="field">Send<select name="timing"><option value="immediate"${selected(v.timing, 'immediate')}>When the timesheet opens for a new starter</option><option value="joining"${selected(v.timing, 'joining')}>Relative to joining date</option></select></label>
      ${af('Days after joining', 'days', v.days, 'number', 'min="0" max="60" required')}`
          : af(
              k === 'monthly' ? 'Day of each month' : 'Day in April',
              'day',
              v.day,
              'number',
              'min="1" max="' + (k === 'annual' ? 30 : 31) + '" required'
            );
      return `<fieldset class="schedule-card" id="${id}"><legend>${mailKinds[k]}</legend><label><input type="checkbox" name="enabled" ${v.enabled ? 'checked' : ''}> Send automatically</label>
      <div class="schedule-controls">${when}${af('Time (IST)', 'time', v.time, 'time', 'required')}</div></fieldset>`;
    })
    .join('');
  const templates = `<p class="sub">Use {name}, {date}, {timesheet} or {financialYear}. Use {balances} in the leave summary.</p>
    ${[
      ['welcomeBody', 'Welcome email body'],
      ['summaryBody', 'Leave summary body']
    ]
      .map(
        ([key, label]) =>
          `<label class="field">${label}<textarea rows="8" maxlength="6000" name="${key}" required>${esc(config[key])}</textarea></label>`
      )
      .join('')}`;
  const panels = { send, schedules, templates, history: '<div id="mail-log"></div>' };
  const labels = {
    send: 'Compose',
    schedules: 'Automation',
    templates: 'Email bodies',
    history: 'History'
  };
  return `<div class="mail-tabs" role="group" aria-label="Email tools">${Object.entries(labels)
    .map(([k, v]) => `<button type="button" data-mail-tab="${k}">${v}</button>`)
    .join('')}</div>
    ${Object.entries(panels)
      .map(
        ([k, html]) =>
          `<section class="mail-panel" data-mail-panel="${k}" hidden>${html}${['schedules', 'templates'].includes(k) ? '<button class="primary" type="button" data-admin="mail-save">Save changes</button>' : ''}</section>`
      )
      .join('')}`;
}
function refreshRecipients() {
  const inputs = all('#mail-recipients input'),
    picked = inputs.filter((el) => el.checked);
  const every = picked.length > 0 && picked.length === inputs.length;
  const bulk = $('#recipient-all');
  bulk.checked = every;
  bulk.indeterminate = !every && picked.length > 0;
  $('#recipient-summary').textContent = every
    ? 'All staff'
    : picked.length
      ? picked.length + ' selected'
      : 'Choose recipients';
  const chips = $('#recipient-chips');
  chips.innerHTML = every
    ? '<button type="button" data-recipient-remove="all" aria-label="Remove all recipients">All staff <span aria-hidden="true">×</span></button>'
    : picked
        .map((input) => {
          const name = input.nextElementSibling.textContent;
          return `<button type="button" data-recipient-remove="${esc(input.value)}" aria-label="Remove ${esc(name)}">${esc(name)} <span aria-hidden="true">×</span></button>`;
        })
        .join('');
}
function closeRecipients(focus = false) {
  const picker = $('#recipient-picker');
  if (!picker?.open) return;
  picker.open = false;
  const search = $('#recipient-search');
  search.value = '';
  for (const label of all('#mail-recipients label')) label.hidden = false;
  $('#recipient-empty').hidden = true;
  if (focus) picker.querySelector('summary').focus();
}
document.addEventListener('input', (e) => {
  if (e.target.id !== 'recipient-search') return;
  const term = e.target.value.trim().toLocaleLowerCase('en-IN');
  const labels = all('#mail-recipients label');
  for (const label of labels)
    label.hidden = !label.textContent.toLocaleLowerCase('en-IN').includes(term);
  $('#recipient-empty').hidden = labels.some((el) => !el.hidden);
});
document.addEventListener('click', (e) => {
  const remove = e.target.closest('[data-recipient-remove]');
  if (remove) {
    for (const option of all('#mail-recipients input'))
      if (remove.dataset.recipientRemove === 'all' || remove.dataset.recipientRemove === option.value)
        option.checked = false;
    refreshRecipients();
    $('#recipient-picker summary').focus();
  }
  if (e.target.closest('[data-recipient-done]')) closeRecipients(true);
  else if (!e.target.closest('#recipient-picker')) closeRecipients();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target.closest('#recipient-picker[open]')) {
    e.preventDefault();
    closeRecipients(true);
  }
});
function emailTab(key) {
  S.mailTab = key;
  for (const el of all('[data-mail-panel]')) el.hidden = el.dataset.mailPanel !== key;
  for (const el of all('[data-mail-tab]'))
    el.setAttribute('aria-pressed', String(el.dataset.mailTab === key));
  const welcome = $('#schedule-welcome');
  if (welcome)
    for (const k of ['days', 'time'])
      welcome.querySelector('[name=' + k + ']').closest('label').hidden =
        welcome.querySelector('[name=timing]').value === 'immediate';
  if (key === 'history') renderEmailHistory();
}
function renderEmailHistory() {
  const rows = S.mailHistory || [];
  $('#mail-log').innerHTML = rows.length
    ? `<div class="admin-table"><table class="simple"><thead><tr><th>Staff member</th><th>Email</th><th>When (IST)</th><th>Delivery</th></tr></thead><tbody>${rows.map((m) => `<tr><td>${esc(S.admin.people.find((p) => p.id === m.employee)?.name || m.employee)}</td><td>${esc(mailKinds[m.kind] || m.kind)}<small>${m.origin === 'manual' ? 'Sent by HR' : 'Automatic'}</small></td><td>${esc(indiaTimestamp_(m.delivered || m.date))}</td><td>${esc(m.state)}${['failed', 'uncertain'].includes(m.state) ? ` <button data-admin="retry" data-id="${esc(m.id)}" data-uncertain="${m.state === 'uncertain'}">Review delivery</button>` : ''}</td></tr>`).join('')}</tbody></table></div>${S.mailCursor ? '<button data-admin="mail-more">Earlier emails</button>' : ''}`
    : '<p>No emails have been queued yet.</p>';
}
async function emailCommand(action, el) {
  if (action === 'mail-more') {
    const data = await api('emailHistory', { cursor: S.mailCursor });
    if (!$('#mail-log')) return;
    S.mailHistory.push(...data.rows);
    S.mailCursor = data.next;
    return renderEmailHistory();
  }
  if (action === 'mail-save') {
    const config = { ...S.admin.emailSettings };
    for (const k of ['welcome', 'monthly', 'annual']) {
      const root = '#schedule-' + k;
      for (const input of all('input', $(root))) if (!input.reportValidity()) return;
      const f = formValues(root);
      config[k] = k === 'welcome' ? { ...f, days: Number(f.days) } : { ...f, day: Number(f.day) };
    }
    for (const k of ['welcomeBody', 'summaryBody']) {
      const field = $('[name=' + k + ']');
      if (!field.reportValidity()) return;
      config[k] = field.value;
    }
    const r = await api('emailSettings', { base: config.revision, settings: config, request: uid() });
    S.admin.emailSettings = r.settings;
    announce('Email settings saved');
    return;
  }
  if (action === 'mail-review') {
    const audience = $('#recipient-all').checked ? 'all' : 'selected',
      kind = $('#mail-kind').value;
    const ids = all('[name=recipient]:checked').map((el) => el.value);
    const people = emailRecipients(kind).filter((p) => audience === 'all' || ids.includes(p.id));
    if (!people.length) throw Error('Choose at least one staff member.');
    S.mailRequest = { audience, kind, ids, request: uid() };
    return modal(
      'Review email',
      `<p>Send <strong>${esc(mailKinds[kind])}</strong> to ${people.length} ${people.length === 1 ? 'person' : 'people'}?</p>
      <p>${people.map((p) => esc(p.name)).join(', ')}</p>${kind === 'welcome' ? '<p class="sub">Welcome emails also copy the staff member’s configured supervisors and welcome contacts.</p>' : ''}
      <button class="primary" data-admin="mail-send">Queue email</button>`,
      el
    );
  }
  if (action === 'mail-send' && S.mailRequest) {
    const r = await api('sendEmail', S.mailRequest);
    S.mailRequest = null;
    dialog.close();
    S.mailTab = 'history';
    announce(r.count + (r.count === 1 ? ' email queued' : ' emails queued'));
    return show('admin', false);
  }
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'mail-kind') {
    closeRecipients();
    const selected = new Set(all('#mail-recipients input:checked').map((el) => el.value));
    const staff = emailRecipients(e.target.value);
    $('#recipient-all').nextElementSibling.textContent = `All staff (${staff.length})`;
    $('#mail-recipients').innerHTML = recipientOptions(staff);
    for (const input of all('#mail-recipients input')) input.checked = selected.has(input.value);
    refreshRecipients();
  }
  if (e.target.id === 'recipient-all')
    for (const input of all('#mail-recipients input')) input.checked = e.target.checked;
  if (e.target.id === 'recipient-all' || e.target.name === 'recipient') refreshRecipients();
  if (e.target.closest('#schedule-welcome') && e.target.name === 'timing') emailTab('schedules');
});
