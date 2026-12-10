import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lib } from './harness.mjs';
import { platform } from './mock-platform.mjs';
const date = process.env.DEMO_TODAY || '2026-12-04';
const { call, ctx } = platform(date),
  accounts = new Set(['staff-one', 'staff-two', 'hr-team', 'owner']);
if (process.env.DEMO_ROLES === '1') {
  for (const [role, name] of [
    ['intern', 'Meera Joshi'],
    ['volunteer', 'Kabir Das'],
    ['consultant', 'Sara Paul']
  ]) {
    accounts.add(role);
    call('person', {
      request: role,
      person: { role, name, email: role + '@example.org', joined: '2025-04-01' }
    });
  }
}
if (date === '2027-03-01') {
  call('policy', {
    request: randomUUID(),
    base: 0,
    reason: 'Calendar for team planning',
    holidays: {
      '2027-04-14': 'Ambedkar Jayanti',
      '2027-05-01': 'Maharashtra Day'
    }
  });
}
for (const [d, fields] of [
  [
    '2026-12-01',
    {
      checkIn: '09:00',
      checkOut: '16:30',
      activities: 'Planned the December programme.\nBooked the training room.'
    }
  ],
  ['2026-12-02', { checkIn: '09:15', activities: 'Prepared workshop materials.' }]
]) {
  call(
    'saveDay',
    {
      employee: 'staff-one',
      date: d,
      request: randomUUID(),
      base: Object.fromEntries(Object.keys(fields).map((k) => [k, ''])),
      patch: fields
    },
    'staff-one@example.org'
  );
}
ctx.meetings = (_actor, day) => ({
  state: 'ready',
  events: [{ title: 'Programme planning', start: day + 'T10:00:00+05:30', end: day + 'T10:30:00+05:30' }]
});
ctx.writeLeaveCalendar = () => ({
  status: 200,
  data: { htmlLink: 'https://calendar.google.com/calendar/event?eid=demo' }
});
ctx.pdf = (html) => {
  const render = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {chromium} from '@playwright/test';import {readFileSync} from 'node:fs';const browser=await chromium.launch();try{const p=await browser.newPage();await p.setContent(readFileSync(0,'utf8'));process.stdout.write((await p.pdf({preferCSSPageSize:true})).toString('base64'));}finally{await browser.close();}"
    ],
    { input: html, encoding: 'utf8', timeout: 25000, maxBuffer: 15000000 }
  );
  if (render.status !== 0) throw Error('The development PDF renderer is unavailable.');
  return render.stdout;
};
ctx.url = 'http://127.0.0.1:' + (process.env.PORT || 4173) + '/';
lib.backUpTimesheet();
const html = (await readFile(new URL('../dist/index.html', import.meta.url), 'utf8')).replaceAll(
  '__RUBAROO_ACCOUNT_RETURN__',
  encodeURIComponent('http://127.0.0.1:' + (process.env.PORT || 4173) + '/')
);
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.end('ok');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/test-embed') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(
        '<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{margin:0}iframe{width:100%;height:100vh;border:0}</style><iframe title="Timesheet" sandbox="allow-downloads allow-scripts allow-same-origin allow-forms" src="http://127.0.0.1:4173/?as=staff-two&amp;employee=staff-one&amp;date=2026-12-01"></iframe>'
      );
      return;
    }
    if (req.method === 'GET' && url.pathname === '/') {
      const role = url.searchParams.get('as');
      if (role && accounts.has(role))
        res.setHeader('Set-Cookie', 'local_account=' + role + '; HttpOnly; SameSite=Strict; Path=/');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      const cookie = req.headers.cookie?.match(/(?:^|;\s*)local_account=([\w-]+)/)?.[1] || 'staff-one';
      const viewer = accounts.has(role) ? role : cookie;
      res.end(
        html.replace(
          '__RUBAROO_VIEWER__',
          encodeURIComponent((accounts.has(viewer) ? viewer : 'unknown') + '@example.org')
        )
      );
      return;
    }
    if (req.method !== 'POST' || url.pathname !== '/api') {
      res.writeHead(404);
      res.end();
      return;
    }
    const parts = [];
    let size = 0;
    for await (const t of req) {
      size += t.length;
      if (size > 20000000) throw Error('Request too large');
      parts.push(t);
    }
    const { method, params } = JSON.parse(Buffer.concat(parts).toString());
    const cookie = req.headers.cookie?.match(/(?:^|;\s*)local_account=([\w-]+)/)?.[1] || 'staff-one';
    ctx.email = (accounts.has(cookie) ? cookie : 'unknown') + '@example.org';
    const result = lib.rpc(method, params);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(result));
  } catch (e) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: false, code: e.code || 'temporary', message: e.message }));
  }
});
server.listen(Number(process.env.PORT || 4173), '127.0.0.1', () =>
  console.log('Rubaroo development server on loopback port ' + server.address().port)
);
