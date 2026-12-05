import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
const names = [
  'LocalTime',
  'Ledger',
  'Service',
  'Backup',
  'LegacyArchive',
  'Migration',
  'Runtime',
  'Firestore'
];
const source = names
  .map((n) => readFileSync(new URL('../src/' + n + '.js', import.meta.url), 'utf8'))
  .join('\n');
export const lib = vm.createContext({
  console,
  Date,
  Set,
  Map,
  Math,
  JSON,
  Object,
  Array,
  Number,
  String,
  RegExp,
  Error
});
vm.runInContext(source, lib);
export class MemoryStore {
  constructor() {
    this.docs = new Map();
    this.version = 0;
  }
  get(path) {
    return structuredClone(this.docs.get(path) || null);
  }
  many(paths) {
    return Object.fromEntries(paths.map((p) => [p, this.get(p)]).filter(([, v]) => v));
  }
  prefix(collection, prefix) {
    return [...this.docs.values()]
      .filter((r) => r.path.startsWith(collection + '/' + prefix))
      .map((r) => structuredClone(r));
  }
  where(collection, field, value, limit = 200) {
    return this.prefix(collection, '')
      .filter((r) => r.value[field] === value)
      .slice(0, limit);
  }
  calendarMonth(id, month, fy) {
    return {
      entries: this.prefix('entries', id + '~' + month),
      book: this.get('books/' + id + '~' + fy),
      years: this.prefix('books', id + '~').map((r) => r.value.fy)
    };
  }
  balanceBooks(employeeIds) {
    return this.prefix('books', '').filter((row) => employeeIds.includes(row.value.employee));
  }
  recent(collection, field, limit) {
    return this.prefix(collection, '')
      .sort((a, b) => String(b.value[field]).localeCompare(String(a.value[field])))
      .slice(0, limit);
  }
  page(col, token, _, limit = 100) {
    const rows = this.prefix(col, '').sort((a, b) => a.path.localeCompare(b.path)),
      i = Number(token || 0);
    return { rows: rows.slice(i, i + limit), next: rows.length > i + limit ? String(i + limit) : '' };
  }
  commit(writes) {
    for (const w of writes) {
      const existing = this.docs.get(w.path);
      if ((existing?.token ?? null) !== w.token) lib.problem_('busy', 'Concurrent update.');
    }
    for (const w of writes)
      this.docs.set(w.path, {
        path: w.path,
        value: structuredClone(w.value),
        token: String(++this.version)
      });
  }
}
export function harness(date = '2026-12-04') {
  const db = new MemoryStore(),
    ctx = {
      db,
      email: 'owner@example.org',
      owner: 'owner@example.org',
      hrEmail: 'hr@example.org',
      domain: 'example.org',
      cc: [],
      project: 'demo-project',
      url: 'https://example.org/app',
      now: () => new Date().toISOString(),
      today: () => date,
      hash: (s) => createHash('sha256').update(s).digest('hex')
    };
  lib.bootstrapStore_(ctx);
  const call = (method, params = {}, email = ctx.email) =>
    lib.appService_({ ...ctx, email })(method, params);
  for (const [id, name, role] of [
    ['staff-one', 'Workshop Coordinator', 'staff'],
    ['staff-two', 'Programme Associate', 'staff'],
    ['hr-team', 'People Team', 'hr']
  ]) {
    call('person', {
      request: id,
      person: { name, joined: '2024-04-01', email: id + '@example.org', role }
    });
  }
  return { db, ctx, call, uid: randomUUID };
}
