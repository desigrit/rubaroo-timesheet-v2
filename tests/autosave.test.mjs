import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const code = readFileSync(new URL('../src/Autosave.js', import.meta.url), 'utf8');
const Draft = vm.runInNewContext(code + '\nDraftQueue', {
  setTimeout,
  clearTimeout,
  Date,
  JSON,
  Math,
  Set,
  Object,
  Array
});
function fixture(send, storage = new Map()) {
  const s = {
    getItem: (k) => storage.get(k),
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k)
  };
  const q = new Draft({
    send,
    storage: s,
    key: 'actor/tab',
    uid: randomUUID,
    changed: () => {},
    accepted: () => {},
    delay: 60000
  });
  return { q, storage };
}
test('accepting the current version of a conflicted field still saves the other fields for that day', async () => {
  const calls = [];
  const { q } = fixture(async (x) => {
    calls.push(x);
    return calls.length === 1
      ? {
          conflict: true,
          fields: ['activities'],
          entry: { fields: { activities: 'Colleague change', reflection: '' } }
        }
      : { entry: {} };
  });
  q.edit('p', '2026-12-03', 'activities', 'My version', 'Earlier');
  q.edit('p', '2026-12-03', 'reflection', 'A quiet morning', '');
  await q.flush(true);
  q.resolve(q.items[0].request, false);
  await q.flush(true);
  clearTimeout(q.timer);
  assert.equal(calls[1].patch.reflection, 'A quiet morning');
  assert.equal('activities' in calls[1].patch, false);
  assert.notEqual(calls[1].request, calls[0].request);
  assert.equal(q.items.length, 0);
});
test('typing coalesces, dates stay independent, pending text survives reopening the tab', async () => {
  const calls = [],
    res = { entry: {} };
  const { q, storage } = fixture(async (x) => {
    calls.push(x);
    return res;
  });
  q.edit('p', '2026-12-01', 'activities', 'A', '');
  q.edit('p', '2026-12-01', 'activities', 'AB', 'A');
  q.edit('p', '2026-12-02', 'checkIn', '09:00', '');
  clearTimeout(q.timer);
  const { q: r } = fixture(async (x) => {
    calls.push(x);
    return res;
  }, storage);
  await r.flush(true);
  clearTimeout(r.timer);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].patch.activities, 'AB');
  assert.equal(calls[0].base.activities, '');
  assert.equal(storage.size, 0);
});
test('edits made while a request is in flight survive its acknowledgement', async () => {
  let done;
  const sent = [];
  const { q } = fixture(async (v) => {
    sent.push(v);
    if (sent.length === 1)
      await new Promise((r) => {
        done = r;
      });
    return { entry: {} };
  });
  q.edit('p', '2026-12-02', 'activities', 'First', '');
  const flush = q.flush(true);
  q.edit('p', '2026-12-02', 'activities', 'Second', 'First');
  done();
  await flush;
  assert.equal(q.overlay('p', '2026-12-02', {}).activities, 'Second');
  await q.flush(true);
  clearTimeout(q.timer);
  assert.equal(sent[1].base.activities, 'First');
  assert.notEqual(sent[0].request, sent[1].request);
});
test('retry reuses request ID, and a conflicted date never blocks another date', async () => {
  const calls = [];
  const { q } = fixture(async (x) => {
    calls.push(x);
    if (calls.length === 1) throw Error('Offline');
    if (x.date.endsWith('01'))
      return { conflict: true, fields: ['activities'], entry: { fields: { activities: 'Theirs' } } };
    return { entry: {} };
  });
  q.edit('p', '2026-12-01', 'activities', 'Mine', '');
  await q.flush(true);
  q.edit('p', '2026-12-02', 'activities', 'Other date', '');
  await q.flush(true);
  assert.equal(calls[0].request, calls[1].request);
  assert.equal(q.items.length, 1);
  assert.equal(q.items[0].block, 'conflict');
  const id = q.items[0].request;
  q.resolve(id, true);
  assert.notEqual(q.items[0].request, id);
  assert.equal(q.items[0].base.activities, 'Theirs');
  clearTimeout(q.timer);
});
