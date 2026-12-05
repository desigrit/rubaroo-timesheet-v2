import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
const names = [
  'LocalTime',
  'Ledger',
  'Email',
  'Calendar',
  'ExportRows',
  'SheetExport',
  'Pdf',
  'Service',
  'Backup',
  'Recovery',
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
  constructor(base, generation = '', staging = false) {
    this.docs = base?.docs || new Map();
    this.counter = base?.counter || { value: 0 };
    this.physical = (path) =>
      path.replace(/^[^/]+/, (col) =>
        !generation || ['ops', 'system'].includes(col) || (col === 'mail' && !staging)
          ? col
          : 'r' + generation + '_' + col
      );
  }
  get(path) {
    const row = this.docs.get(this.physical(path));
    return row ? { ...structuredClone(row), path } : null;
  }
  many(paths) {
    return Object.fromEntries(paths.map((p) => [p, this.get(p)]).filter(([, v]) => v));
  }
  prefix(collection, prefix) {
    return [...this.docs.values()]
      .filter((r) => r.path.startsWith(this.physical(collection + '/' + prefix)))
      .map((r) => ({ ...structuredClone(r), path: collection + r.path.slice(r.path.indexOf('/')) }));
  }
  where(collection, field, value, limit = 200) {
    return this.prefix(collection, '')
      .filter((r) => r.value[field] === value)
      .slice(0, limit);
  }
  range(col, start, end) {
    return this.prefix(col, '').filter((r) => r.path >= col + '/' + start && r.path <= col + '/' + end);
  }
  calendarMonth(id, month, fy, withAccess = false, nearby = false) {
    const start = nearby ? lib.addMonths_(month + '-01', -1) : month + '-01',
      end = lib.addDays_(lib.addMonths_(month + '-01', nearby ? 2 : 1), -1);
    return {
      records: this.many([
        ...(withAccess ? ['config/roster', 'config/policy'] : []),
        ...[...new Set([fy, lib.fiscal_(start), lib.fiscal_(end)])].map((y) => 'books/' + id + '~' + y)
      ]),
      entries: this.range('entries', id + '~' + start, id + '~' + end),
      book: this.get('books/' + id + '~' + fy),
      years: this.prefix('books', id + '~').map((r) => r.value.fy)
    };
  }
  balanceBooks(employeeIds) {
    return this.prefix('books', '').filter((row) => employeeIds.includes(row.value.employee));
  }
  recent(collection, field, limit, cursor) {
    return this.prefix(collection, '')
      .filter(
        (r) =>
          !cursor ||
          r.value[field] < cursor.created ||
          (r.value[field] === cursor.created && r.path < collection + '/' + cursor.id)
      )
      .sort(
        (a, b) =>
          String(b.value[field]).localeCompare(String(a.value[field])) || b.path.localeCompare(a.path)
      )
      .slice(0, limit);
  }
  page(col, token, _, limit = 100) {
    const rows = this.prefix(col, '').sort((a, b) =>
        Buffer.compare(Buffer.from(a.path), Buffer.from(b.path))
      ),
      i = Number(token || 0);
    return { rows: rows.slice(i, i + limit), next: rows.length > i + limit ? String(i + limit) : '' };
  }
  commit(writes) {
    for (const w of writes) {
      const existing = this.docs.get(this.physical(w.path));
      if ((existing?.token ?? null) !== w.token) lib.problem_('busy', 'Concurrent update.');
    }
    for (const w of writes)
      this.docs.set(this.physical(w.path), {
        path: this.physical(w.path),
        value: structuredClone(w.value),
        token: String(++this.counter.value)
      });
  }
  remove(rows) {
    for (const row of rows) {
      if (this.get(row.path)?.token !== row.token) lib.problem_('busy', 'Concurrent update.');
      this.docs.delete(this.physical(row.path));
    }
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
