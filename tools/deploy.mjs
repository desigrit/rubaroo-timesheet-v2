import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url)),
  env = process.env;
const project = env.RUBAROO_PROJECT_ID,
  owner = env.RUBAROO_OWNER_EMAIL,
  domain = env.RUBAROO_WORKSPACE_DOMAIN,
  hr = env.RUBAROO_HR_EMAIL;
if (!project || !owner || !domain || !hr || !owner.endsWith('@' + domain))
  throw Error(
    'Set RUBAROO_PROJECT_ID, RUBAROO_OWNER_EMAIL, RUBAROO_WORKSPACE_DOMAIN and RUBAROO_HR_EMAIL.'
  );
let token = env.GOOGLE_ACCESS_TOKEN;
if (!token && env.GOOGLE_REFRESH_TOKEN && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN
    })
  });
  const data = await r.json();
  if (!r.ok) throw Error('Google deployment authorization could not be refreshed.');
  token = data.access_token;
}
if (!token) throw Error('Authorize the Workspace owner with Apps Script project and deployment scopes.');
const who = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
  headers: { Authorization: 'Bearer ' + token }
});
if (!who.ok || (await who.json()).email?.toLowerCase() !== owner.toLowerCase())
  throw Error('The OAuth identity must match the configured Rubaroo owner.');
const api = async (path, method, body) => {
  const r = await fetch('https://script.googleapis.com/v1/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw Error('Apps Script ' + r.status + ': ' + (e.error?.message || r.statusText));
  }
  return r.status === 204 ? {} : r.json();
};
await mkdir(root + '/.runtime', { recursive: true });
const stateFile = root + '/.runtime/deployment.json';
let state = {};
try {
  state = JSON.parse(await readFile(stateFile, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
}
if (state.owner && state.owner !== owner)
  throw Error('The deployment journal belongs to a different owner.');
if (state.project && state.project !== project)
  throw Error('The deployment journal belongs to a different Google Cloud project.');
state.owner = owner;
state.project = project;
const record = () => writeFile(stateFile, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
execFileSync(process.execPath, ['tools/build.mjs'], { cwd: root, stdio: 'inherit' });
const dir = root + '/dist/apps-script',
  entries = await readdir(dir),
  files = [];
for (const name of entries) {
  const parts = name.match(/^(.+)\.(gs|html|json)$/);
  if (!parts) continue;
  files.push({
    name: parts[1],
    type: { gs: 'SERVER_JS', html: 'HTML', json: 'JSON' }[parts[2]],
    source: await readFile(dir + '/' + name, 'utf8')
  });
}
const supplied = env.RUBAROO_SCRIPT_ID;
if (supplied && state.scriptId && supplied !== state.scriptId)
  throw Error('The configured script differs from the existing deployment journal.');
if (!state.scriptId) {
  state.scriptId = supplied || (await api('projects', 'POST', { title: 'Rubaroo Timesheet' })).scriptId;
  await record();
}
const prefix = 'projects/' + encodeURIComponent(state.scriptId);
// Refuse to replace unrelated existing Apps Script projects.
const old = await api(prefix + '/content', 'GET');
if (
  (old.files || []).some((f) => !['appsscript', 'Code', ...files.map((x) => x.name)].includes(f.name)) ||
  (old.files || []).some(
    (f) =>
      f.name === 'Code' &&
      f.source.replace(/\s/g, '') !== 'functionmyFunction(){}' &&
      f.source.trim() !== ''
  )
)
  throw Error('Use a dedicated Apps Script project for Rubaroo Timesheet.');
await api(prefix + '/content', 'PUT', { files });
const version = JSON.parse(await readFile(root + '/package.json')).version;
const v = await api(prefix + '/versions', 'POST', { description: 'Rubaroo Timesheet ' + version });
const config = {
  versionNumber: v.versionNumber,
  manifestFileName: 'appsscript',
  description: 'Rubaroo Timesheet ' + version
};
let id = env.RUBAROO_DEPLOYMENT_ID || state.deploymentId;
if (!id) {
  const existing = (await api(prefix + '/deployments', 'GET')).deployments || [];
  const live = existing.filter((d) => d.deploymentConfig?.description?.startsWith('Rubaroo Timesheet '));
  if (live.length > 1) throw Error('Choose the existing RUBAROO_DEPLOYMENT_ID.');
  id = live[0]?.deploymentId;
}
const deployment = id
  ? await api(prefix + '/deployments/' + encodeURIComponent(id), 'PUT', { deploymentConfig: config })
  : await api(prefix + '/deployments', 'POST', config);
state.deploymentId = deployment.deploymentId;
state.url = deployment.entryPoints?.find((p) => p.entryPointType === 'WEB_APP')?.webApp?.url;
state.version = v.versionNumber;
await record();
if (!state.url) throw Error('Google did not return a web app URL.');
console.log('Workspace web app: ' + state.url);
