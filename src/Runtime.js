'use strict';

function runtime_() {
  const prop = Object.assign(
      {},
      typeof INSTALLATION_ === 'undefined' ? {} : INSTALLATION_,
      PropertiesService.getScriptProperties().getProperties()
    ),
    domain = (prop.WORKSPACE_DOMAIN || '').toLowerCase();
  if (!domain || !fieldEmail_(prop.OWNER_EMAIL || '') || !fieldEmail_(prop.HR_EMAIL || ''))
    problem_('setup', 'Complete the Workspace configuration.');
  return {
    domain,
    email: Session.getActiveUser().getEmail(),
    owner: email_(prop.OWNER_EMAIL),
    hrEmail: email_(prop.HR_EMAIL),
    cc: (prop.WELCOME_CC || '').split(',').map(email_).filter(Boolean),
    db: firestore_(prop.PROJECT_ID, prop.ACTIVE_GENERATION || ''),
    generation: prop.ACTIVE_GENERATION || '',
    calendarHint: {
      get: () => CacheService.getUserCache().get('calendar-person'),
      set: (id) => {
        if (id) CacheService.getUserCache().put('calendar-person', id, 21600);
      }
    },
    project: prop.PROJECT_ID,
    backupFolder: prop.BACKUP_FOLDER_ID || '',
    url: prop.APP_URL || ScriptApp.getService().getUrl(),
    today: () => Utilities.formatDate(new Date(), INDIA_ZONE_, 'yyyy-MM-dd'),
    now: () => new Date().toISOString(),
    hash: (s) =>
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
        .map((b) => ('0' + ((b + 256) % 256).toString(16)).slice(-2))
        .join('')
  };
}
function doGet(e) {
  if (e?.parameter?.state && (e.parameter.code || e.parameter.error))
    return finishCalendarConsent_(e.parameter);
  const view =
    typeof RUBAROO_HTML_ === 'string'
      ? HtmlService.createHtmlOutput(RUBAROO_HTML_)
      : HtmlService.createTemplateFromFile('Index').evaluate();
  const configured = PropertiesService.getScriptProperties().getProperty('APP_URL');
  const target = accountReturn_(configured || ScriptApp.getService().getUrl(), e?.parameter);
  view.setContent(
    view
      .getContent()
      .replace('__RUBAROO_VIEWER__', encodeURIComponent(email_(Session.getActiveUser().getEmail())))
      .replaceAll('__RUBAROO_ACCOUNT_RETURN__', encodeURIComponent(target))
      .replace('__RUBAROO_ROUTE__', target.split('?')[1] || '')
  );
  return view
    .setTitle('Rubaroo Timesheet')
    .setFaviconUrl('https://www.rubaroo.org/img/favicon.ico')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
function accountReturn_(deployment, params = {}) {
  if (
    !/^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+\/s|macros\/s)\/[\w-]+\/(?:exec|dev)$/.test(
      deployment
    )
  )
    throw Error('Configure the Workspace web app URL in APP_URL.');
  const q = [];
  if (['home', 'sheet', 'dashboard', 'instructions', 'team', 'admin'].includes(params.view))
    q.push('view=' + params.view);
  if (/^[\w-]{1,150}$/.test(params.employee || ''))
    q.push('employee=' + encodeURIComponent(params.employee));
  if (/^\d{4}-\d\d-\d\d$/.test(params.date || '')) q.push('date=' + encodeURIComponent(params.date));
  return deployment + (q.length ? '?' + q.join('&') : '');
}
function include_(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
function rpc(method, params) {
  try {
    if (typeof method !== 'string') problem_('invalid', 'Unknown action.');
    const ctx = runtime_();
    const changed = () =>
      problem_('restored', 'A backup was restored. Reopen the timesheet to use the restored records.');
    if (method !== 'bootstrap' && (params?.expectedGeneration || '') !== (ctx.generation || ''))
      changed();
    const call = appService_(ctx);
    try {
      const invoke = () => call(method, params);
      const result = [
        'person',
        'sendEmail',
        'emailSettings',
        'leaveCalendarEvent',
        'setLeaveCalendar'
      ].includes(method)
        ? restoreLock_(() => {
            if (
              (PropertiesService.getScriptProperties().getProperty('ACTIVE_GENERATION') || '') !==
              ctx.generation
            )
              changed();
            return invoke();
          })
        : invoke();
      if (
        [
          'saveDay',
          'finance',
          'financialYear',
          'policy',
          'person',
          'retryMail',
          'sendEmail',
          'emailSettings',
          'leaveCalendarEvent',
          'setLeaveCalendar'
        ].includes(method) &&
        (PropertiesService.getScriptProperties().getProperty('ACTIVE_GENERATION') || '') !==
          ctx.generation
      )
        changed();
      return { ok: true, result };
    } catch (err) {
      if (err.code !== 'uninitialised' || method !== 'bootstrap') throw err;
      initialiseTimesheet();
      return { ok: true, result: call(method, params) };
    }
  } catch (e) {
    const code = e.code || 'temporary';
    if (!e.code) console.error(e.name, e.message);
    return {
      ok: false,
      code,
      message: e.code ? e.message : 'The service could not finish. Please retry.'
    };
  }
}
function bootstrapStore_(ctx) {
  const r = ctx.db.get('config/roster'),
    s = ctx.db.get('config/policy'),
    writes = [];
  if (!r)
    writes.push(
      put_(
        'config/roster',
        {
          people: [
            {
              id: 'owner',
              name: 'People Team',
              email: ctx.owner,
              role: 'owner',
              active: true,
              hasTimesheet: false,
              joined: ctx.today(),
              position: 'HR',
              supervisor: '',
              mentor: '',
              revision: 1
            }
          ]
        },
        null
      )
    );
  if (!s) writes.push(put_('config/policy', initialPolicy_(), null));
  ctx.db.commit(writes);
}
function ownerContext_() {
  const ctx = runtime_();
  if (
    email_(Session.getEffectiveUser().getEmail()) !== ctx.owner ||
    email_(Session.getActiveUser().getEmail()) !== ctx.owner
  )
    problem_('forbidden', 'Run this task as the configured Workspace owner.');
  return ctx;
}
function initialiseTimesheet() {
  const ctx = ownerContext_();
  if (!ctx.backupFolder) {
    const folder = DriveApp.createFolder('Rubaroo Timesheet backups');
    ctx.backupFolder = folder.getId();
    PropertiesService.getScriptProperties().setProperty('BACKUP_FOLDER_ID', ctx.backupFolder);
  }
  DriveApp.getFolderById(ctx.backupFolder).getName();
  bootstrapStore_(ctx);
  const existing = new Set(ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction()));
  if (!existing.has('dispatchNotices_'))
    ScriptApp.newTrigger('dispatchNotices_').timeBased().everyMinutes(5).create();
  if (!existing.has('startBackup_'))
    ScriptApp.newTrigger('startBackup_')
      .timeBased()
      .everyDays(1)
      .atHour(2)
      .inTimezone(INDIA_ZONE_)
      .create();
  if (!existing.has('monthlySummaries_'))
    ScriptApp.newTrigger('monthlySummaries_')
      .timeBased()
      .onMonthDay(1)
      .atHour(9)
      .inTimezone(INDIA_ZONE_)
      .create();
}
function buildSummaries_(ctx, date) {
  const roster = ctx.db.get('config/roster').value.people,
    policy = ctx.db.get('config/policy').value;
  for (const p of roster.filter(
    (p) => p.active && p.hasTimesheet !== false && p.joined <= date && leaveEligible_(p)
  )) {
    const path = 'mail/monthly~' + date.slice(0, 7) + '~' + p.id;
    if (ctx.db.get(path)) continue;
    const b = balance_(p, policy, getBooks_(ctx.db, p.id).books, date);
    ctx.db.commit([
      put_(
        path,
        {
          kind: 'monthly',
          employee: p.id,
          date,
          balances: b,
          recipients: [p.email],
          state: 'pending',
          created: ctx.now(),
          attempts: 0
        },
        null
      )
    ]);
  }
}
function monthlySummaries_() {
  const ctx = runtime_();
  if (!ctx.db.get('ops/restoreFence'))
    calendarEmails_(ctx, mailSettings_(ctx.db), ctx.db.get('config/roster').value.people);
}
function mailContent_(ctx, m, p, settings) {
  const app = ctx.url || '',
    opening = 'Hello ' + p.name + ',\n\n';
  const link = app + '?employee=' + encodeURIComponent(p.id),
    days = (n) => n + ' ' + (Math.abs(n) === 1 ? 'day' : 'days');
  if (m.kind === 'shortfall')
    return {
      subject: 'Comp-off exceeds the available balance',
      body:
        opening +
        'Your booking for ' +
        indiaDate_(m.date) +
        ' uses ' +
        days(m.used) +
        ' of comp-off.\nBalance before the change: ' +
        days(m.before) +
        '\nBalance after the change: ' +
        days(m.after) +
        '\n\nNew earnings automatically cover the outstanding shortfall. Reply to HR if the entry needs a correction.\n\n' +
        link +
        '&date=' +
        m.date
    };
  return templateMessage_(ctx, m, p, settings || mailSettings_(ctx.db));
}
function dispatchNotices_() {
  const ctx = runtime_(),
    db = ctx.db,
    roster = db.get('config/roster').value.people;
  if (db.get('ops/restoreFence')) return;
  const settings = mailSettings_(db);
  calendarEmails_(ctx, settings, roster);
  for (const r of db.where('mail', 'state', 'scheduled', 200)) {
    const p = roster.find((p) => p.id === r.value.employee);
    if (!p?.active || !settings.welcome.enabled)
      db.commit([put_(r.path, { ...r.value, state: 'skipped' }, r)]);
    else if (welcomeTime_(p, settings.welcome) <= ctx.now())
      db.commit([put_(r.path, { ...r.value, state: 'pending' }, r)]);
  }
  // An interrupted provider call has an unknown delivery outcome. Review Sent mail
  // before a human retries it; an automatic retry could send a duplicate.
  for (const r of db.where('mail', 'state', 'sending', 30))
    if (Date.parse(ctx.now()) - Date.parse(r.value.claimed) > 15 * 60000)
      db.commit([put_(r.path, { ...r.value, state: 'uncertain' }, r)]);
  let quota = MailApp.getRemainingDailyQuota();
  for (const row of db.where('mail', 'state', 'pending', 25)) {
    const m = row.value,
      p = roster.find((x) => x.id === m.employee);
    if (
      !p ||
      (['monthly', 'shortfall'].includes(m.kind) && !leaveEligible_(p)) ||
      (!p.active && m.kind !== 'shortfall') ||
      (m.origin !== 'manual' && settings[m.kind]?.enabled === false)
    ) {
      db.commit([put_(row.path, { ...m, state: 'skipped' }, row)]);
      continue;
    }
    const recipients = m.kind === 'shortfall' ? [...new Set([p.email, ctx.hrEmail])] : [p.email];
    const cc = (m.cc || []).filter((x) => !recipients.includes(x)),
      cost = recipients.length + cc.length;
    if (cost > quota) break;
    try {
      db.commit([
        put_(row.path, { ...m, state: 'sending', claimed: ctx.now(), attempts: m.attempts + 1 }, row)
      ]);
    } catch (e) {
      if (e.code === 'busy') continue;
      throw e;
    }
    const claimed = db.get(row.path),
      content = mailContent_(ctx, m, p, settings);
    try {
      const args = {
        to: recipients.join(','),
        replyTo: ctx.hrEmail,
        name: 'Rubaroo People Team',
        ...content
      };
      if (cc.length) args.cc = cc.join(',');
      MailApp.sendEmail(args);
    } catch (e) {
      db.commit([
        put_(
          row.path,
          {
            ...claimed.value,
            state: 'uncertain',
            detail: 'Review the sender’s Sent mail before retrying.'
          },
          claimed
        )
      ]);
      continue;
    }
    quota -= cost;
    db.commit([put_(row.path, { ...claimed.value, state: 'sent', delivered: ctx.now() }, claimed)]);
  }
  const progress = PropertiesService.getScriptProperties().getProperty('BACKUP_PROGRESS');
  if (progress) continueBackup_();
  else if (PropertiesService.getScriptProperties().getProperty('RESTORE_CLEANUP')) tidyRestore_(ctx);
}
