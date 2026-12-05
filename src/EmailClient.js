const mailKinds = {
  monthly: 'Leave summary',
  welcome: 'Welcome email',
  annual: 'New financial year',
  shortfall: 'Comp-off shortfall'
};
function emailWorkspace() {
  const staff = S.admin.people.filter((p) => p.active && p.hasTimesheet !== false);
  const config = S.admin.emailSettings;
  const recipients = staff
    .map(
      (p) => `<label><input type="checkbox" name="recipient" value="${esc(p.id)}">${esc(p.name)}</label>`
    )
    .join('');
  const kindOptions = ['monthly', 'welcome', 'annual']
    .map((k) => `<option value="${k}">${mailKinds[k]}</option>`)
    .join('');
  const send = `<div class="mail-compose"><label class="field">Email<select id="mail-kind">${kindOptions}</select></label>
    <fieldset><legend>Recipients</legend><label><input name="audience" type="radio" value="selected" checked> Choose staff</label>
    <label><input name="audience" type="radio" value="all"> All ${staff.length} staff</label><div id="mail-recipients">${recipients}</div></fieldset>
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
    const audience = $('[name=audience]:checked').value,
      kind = $('#mail-kind').value;
    const ids = all('[name=recipient]:checked').map((el) => el.value);
    const people = S.admin.people.filter(
      (p) => p.active && p.hasTimesheet !== false && (audience === 'all' || ids.includes(p.id))
    );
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
  if (e.target.name === 'audience') $('#mail-recipients').hidden = e.target.value === 'all';
  if (e.target.closest('#schedule-welcome') && e.target.name === 'timing') emailTab('schedules');
});
