import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
const root = fileURLToPath(new URL('../', import.meta.url)),
  out = path.join(root, 'dist', 'apps-script');
await mkdir(out, { recursive: true });
const read = (f) => readFile(path.join(root, f), 'utf8');
const write = (f, v) => writeFile(path.join(out, f), v);
const appearance = '<script>' + (await read('src/Appearance.js')) + '</script>';
await write('Appearance.html', appearance);
const modules = [
  'LocalTime',
  'Ledger',
  'Email',
  'Calendar',
  'ExportRows',
  'SheetExport',
  'Pdf',
  'Firestore',
  'Service',
  'Runtime',
  'Backup',
  'Recovery',
  'LegacyArchive',
  'Migration'
];
for (const name of modules) await write(name + '.gs', await read('src/' + name + '.js'));
const logo = await readFile(path.join(root, 'src/rubaroo-logo.png'));
const index = (await read('src/Index.html')).replace(
  '__RUBAROO_LOGO__',
  'data:image/png;base64,' + logo.toString('base64')
);
await write('Index.html', index);
await write('Styles.html', await read('src/Styles.html'));
const autosave = await read('src/Autosave.js'),
  iconSource = await read('src/Icons.js'),
  motionSource = await read('src/Motion.js'),
  admin =
    (await read('src/AdminClient.js')) +
    '\n' +
    (await read('src/BackupClient.js')) +
    '\n' +
    (await read('src/EmailClient.js')) +
    '\n' +
    (await read('src/DayClient.js')),
  dashboard = await read('src/DashboardClient.js'),
  team = (await read('src/TeamClient.js')) + '\n' + (await read('src/GuideClient.js')),
  zip =
    '/*\n' +
    (await read('node_modules/fflate/LICENSE')) +
    '\n*/\n' +
    (await read('node_modules/fflate/umd/index.js')),
  client =
    zip +
    '\n' +
    (await read('src/ExportRows.js')) +
    '\n' +
    (await read('src/Workbook.js')) +
    '\n' +
    (await read('src/LocalTime.js')) +
    '\n' +
    (await read('src/Client.js'))
      .replace('__ICON_CODE__', () => iconSource)
      .replace('__MOTION_CODE__', () => motionSource)
      .replace('__ADMIN_CODE__', () => admin)
      .replace('__TEAM_CODE__', () => team)
      .replace('__DASHBOARD_CODE__', () => dashboard);
await write('Autosave.html', '<script>\n' + autosave + '\n</script>');
await write('Client.html', '<script>\n' + client + '\n</script>');
await write('appsscript.json', await read('appsscript.json'));
const config = {};
for (const k of [
  'PROJECT_ID',
  'OWNER_EMAIL',
  'WORKSPACE_DOMAIN',
  'HR_EMAIL',
  'BACKUP_FOLDER_ID',
  'WELCOME_CC'
])
  if (process.env['RUBAROO_' + k]) config[k] = process.env['RUBAROO_' + k];
await write('Installation.gs', 'const INSTALLATION_ = ' + JSON.stringify(config, null, 2) + ';\n');
const parts = {
  Appearance: appearance,
  Styles: await read('src/Styles.html'),
  Autosave: '<script>' + autosave + '</script>',
  Client: '<script>' + client + '</script>'
};
const html = index.replace(/<\?!= include_\('(\w+)'\); \?>/g, (_, name) => parts[name]);
await writeFile(path.join(root, 'dist', 'index.html'), html);
new vm.Script(autosave + '\n' + client);
const single = [];
for (const n of modules) {
  const js = await read('src/' + n + '.js');
  if (/(?:\|\||&&|\?\?)=/.test(js))
    throw new Error(n + ' uses logical assignment, which the Apps Script editor cannot parse.');
  single.push(js);
}
const bundle =
  'const INSTALLATION_ = ' +
  JSON.stringify(config) +
  ';\nconst RUBAROO_HTML_ = ' +
  JSON.stringify(html) +
  ';\n' +
  single.join('\n');
new vm.Script(bundle);
await writeFile(path.join(root, 'dist', 'RubarooTimesheet.gs'), bundle);
