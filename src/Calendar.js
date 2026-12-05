'use strict';

const PERSONAL_CALENDAR_SCOPE_ = 'https://www.googleapis.com/auth/calendar.events.owned.readonly';
function calendarJson_(url, options) {
  const response = UrlFetchApp.fetch(url, { ...options, muteHttpExceptions: true });
  let data = {};
  try {
    data = JSON.parse(response.getContentText() || '{}');
  } catch {}
  return { status: response.getResponseCode(), data };
}
function calendarClient_() {
  const props = PropertiesService.getScriptProperties();
  return {
    id: props.getProperty('CALENDAR_CLIENT_ID'),
    secret: props.getProperty('CALENDAR_CLIENT_SECRET')
  };
}
function personalCalendarKey_(ctx, email) {
  return 'CALENDAR_GRANT_' + ctx.hash(email_(email));
}
function calendarConsent_(ctx, actor) {
  const { id, secret } = calendarClient_();
  if (!id || !secret) return { state: 'unavailable' };
  const nonce = Utilities.getUuid() + Utilities.getUuid();
  CacheService.getScriptCache().put(
    'cal-state-' + nonce,
    JSON.stringify({ email: actor.email, redirect: ctx.url }),
    600
  );
  const params = {
    client_id: id,
    response_type: 'code',
    redirect_uri: ctx.url,
    state: nonce,
    access_type: 'offline',
    prompt: 'consent',
    login_hint: actor.email,
    hd: ctx.domain,
    scope: 'openid email ' + PERSONAL_CALENDAR_SCOPE_
  };
  return {
    state: 'connect',
    url:
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      Object.entries(params)
        .map(([k, v]) => k + '=' + encodeURIComponent(v))
        .join('&')
  };
}
function finishCalendarConsent_(params) {
  const ctx = runtime_(),
    cache = CacheService.getScriptCache(),
    key = 'cal-state-' + String(params.state || '');
  const raw = cache.get(key);
  cache.remove(key);
  const page = (message) =>
    HtmlService.createHtmlOutput(
      '<!doctype html><html lang="en-IN"><meta name="viewport" content="width=device-width,initial-scale=1"><main style="max-width:34rem;margin:15vh auto;padding:1rem;font:18px/1.5 system-ui"><h1>Google Calendar</h1><p>' +
        message +
        '</p><p>You can close this tab and return to your timesheet.</p></main></html>'
    ).setTitle('Rubaroo Timesheet');
  if (!raw || params.error || !params.code)
    return page('Calendar access was not connected. You can try again from your Day Editor.');
  const saved = JSON.parse(raw),
    actor = appService_(ctx)('calendarIdentity', {}),
    client = calendarClient_();
  if (actor.email !== saved.email || saved.redirect !== ctx.url)
    return page('Open the timesheet with the same Rubaroo account and try again.');
  const token = calendarJson_('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: {
      client_id: client.id,
      client_secret: client.secret,
      redirect_uri: saved.redirect,
      code: params.code,
      grant_type: 'authorization_code'
    }
  });
  if (
    token.status !== 200 ||
    !token.data.refresh_token ||
    !(token.data.scope || '').split(' ').includes(PERSONAL_CALENDAR_SCOPE_)
  )
    return page(
      'Google Calendar did not grant access. Try connecting again and select the calendar permission.'
    );
  const profile = calendarJson_('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: 'Bearer ' + token.data.access_token }
  });
  if (
    profile.status !== 200 ||
    profile.data.email_verified !== true ||
    email_(profile.data.email) !== actor.email ||
    profile.data.hd !== ctx.domain
  )
    return page('Choose the Workspace account shown on your timesheet.');
  const key_ = personalCalendarKey_(ctx, actor.email);
  PropertiesService.getScriptProperties().setProperty(key_, token.data.refresh_token);
  cache.put(key_, token.data.access_token, Math.min(3300, token.data.expires_in || 3300));
  return page('Your calendar is connected. Your meetings are ready in the Day Editor.');
}
function calendarToken_(ctx, actor) {
  const key = personalCalendarKey_(ctx, actor.email),
    cache = CacheService.getScriptCache();
  const cached = cache.get(key);
  if (cached) return cached;
  const props = PropertiesService.getScriptProperties(),
    refresh = props.getProperty(key);
  if (!refresh) return null;
  const client = calendarClient_();
  const r = calendarJson_('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: {
      client_id: client.id,
      client_secret: client.secret,
      refresh_token: refresh,
      grant_type: 'refresh_token'
    }
  });
  if (r.status === 400 && r.data.error === 'invalid_grant') {
    props.deleteProperty(key);
    return null;
  }
  if (r.status !== 200) problem_('temporary', 'Google Calendar could not connect. Try again.');
  cache.put(key, r.data.access_token, Math.min(3300, r.data.expires_in || 3300));
  return r.data.access_token;
}
function personalMeetings_(ctx, actor, a) {
  if (!actor.active || actor.hasTimesheet === false || a.employee !== actor.id)
    problem_('forbidden', 'Only the owner of this timesheet can see meeting suggestions.');
  const date = isoDate_(a.date);
  if (ctx.meetings) return ctx.meetings(actor, date);
  const token = calendarToken_(ctx, actor);
  if (!token) return calendarConsent_(ctx, actor);
  const params = {
    timeMin: date + 'T00:00:00+05:30',
    timeMax: addDays_(date, 1) + 'T00:00:00+05:30',
    singleEvents: 'true',
    orderBy: 'startTime',
    eventTypes: 'default',
    maxResults: '250',
    fields: 'nextPageToken,items(id,summary,start,end,status,attendees(self,responseStatus))'
  };
  const events = [];
  do {
    const query = Object.entries(params)
      .map(([k, v]) => k + '=' + encodeURIComponent(v))
      .join('&');
    const r = calendarJson_('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + query, {
      headers: { Authorization: 'Bearer ' + token }
    });
    if (r.status === 401) {
      CacheService.getScriptCache().remove(personalCalendarKey_(ctx, actor.email));
      problem_('temporary', 'Your calendar session refreshed. Try again.');
    }
    if (r.status !== 200) problem_('temporary', 'Your Google Calendar could not be opened. Try again.');
    for (const e of r.data.items || [])
      if (
        e.status !== 'cancelled' &&
        e.summary &&
        e.start?.dateTime &&
        !e.attendees?.some((x) => x.self && x.responseStatus === 'declined')
      )
        events.push({
          title: String(e.summary).slice(0, 500),
          start: e.start.dateTime,
          end: e.end?.dateTime || ''
        });
    params.pageToken = r.data.nextPageToken;
  } while (params.pageToken);
  return { state: 'ready', events };
}
function hrCalendarEvent_(ctx, actor, p, date, policy, remove) {
  if (actor.id !== p.id) reqHR_(actor);
  date = isoDate_(date);
  const path = 'entries/' + p.id + '~' + date,
    entry = ctx.db.get(path),
    old = entry?.value.calendarEvent;
  if (!entry || (!entry.value.fields.leave && !remove))
    problem_('invalid', 'Record and save leave before adding it to the HR calendar.');
  if (remove && !old) return { link: '', leave: '' };
  const calendar = old?.calendar || policy.leaveCalendar || HR_LEAVE_CALENDAR_;
  const eventId =
    old?.id ||
    ctx.hash('rubaroo|' + p.id + '|' + date + '|' + (entry.value.calendarRevision || 0)).slice(0, 40);
  const leave = entry.value.fields.leave;
  const event = {
    id: eventId,
    summary: p.name + (leave.endsWith(':1') ? ' · Half-day leave' : ' · Leave'),
    start: { date },
    end: { date: addDays_(date, 1) },
    transparency: 'transparent',
    extendedProperties: { private: { rubarooEvent: eventId } }
  };
  const base =
    'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendar) + '/events';
  const request =
    ctx.writeLeaveCalendar ||
    ((method, url, data) =>
      calendarJson_(url, {
        method,
        headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
        ...(data ? { contentType: 'application/json', payload: JSON.stringify(data) } : {})
      }));
  const item = base + '/' + eventId + '?sendUpdates=none';
  let r;
  if (remove) r = request('delete', item);
  else {
    r = request('post', base + '?sendUpdates=none', event);
    if (r.status === 409) {
      const d = request('get', base + '/' + eventId);
      if (d.data.extendedProperties?.private?.rubarooEvent !== eventId)
        problem_('invalid', 'HR needs to review the existing calendar event.');
      const { id, ...update } = event;
      r = request('patch', item, update);
    }
  }
  if (!(r.status >= 200 && r.status < 300) && !(remove && [404, 410].includes(r.status)))
    problem_(
      'calendar',
      'The HR leave calendar could not be updated. HR can check the calendar ID and the People Team’s editing access.'
    );
  const record = remove
    ? null
    : { id: eventId, calendar, link: r.data.htmlLink || old?.link || '', leave };
  ctx.db.commit([
    put_(
      path,
      {
        ...entry.value,
        calendarEvent: record,
        calendarRevision: (entry.value.calendarRevision || 0) + (remove ? 1 : 0)
      },
      entry
    )
  ]);
  return { link: record?.link || '', leave: record?.leave || '' };
}
function verifyTimesheetCalendar() {
  const ctx = ownerContext_();
  const calendar = ctx.db.get('config/policy').value.leaveCalendar || HR_LEAVE_CALENDAR_;
  const client = calendarClient_();
  const r = calendarJson_(
    'https://www.googleapis.com/calendar/v3/calendars/' +
      encodeURIComponent(calendar) +
      '/events?maxResults=1&fields=accessRole',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }
  );
  const role = r.data.accessRole || 'unavailable';
  const result = {
    meetingClientConfigured: !!(client.id && client.secret),
    hrCalendarRole: role,
    canAddLeave: ['writer', 'owner'].includes(role),
    status: r.status
  };
  console.log(JSON.stringify(result));
  return result;
}
