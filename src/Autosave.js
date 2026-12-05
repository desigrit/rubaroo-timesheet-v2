'use strict';

// Each browser tab owns a journal. An edit being sent is immutable. New typing
// creates another draft, so an old response never erases a newer value.
class DraftQueue {
  constructor({ send, storage, key, uid, changed, accepted, delay = 650, now = Date.now }) {
    this.send = send;
    this.storage = storage;
    this.key = key;
    this.uid = uid;
    this.changed = changed;
    this.accepted = accepted;
    this.delay = delay;
    this.now = now;
    this.running = false;
    this.storageIssue = false;
    this.timer = null;
    this.lastSaved = '';
    this.items = [];
    try {
      this.items = JSON.parse(storage.getItem(key) || '[]');
    } catch (e) {
      this.storageIssue = true;
    }
    this.schedule();
  }
  persist() {
    try {
      if (this.items.length) this.storage.setItem(this.key, JSON.stringify(this.items));
      else this.storage.removeItem(this.key);
      this.storageIssue = false;
    } catch (e) {
      this.storageIssue = true;
    }
    this.changed();
  }
  schedule(ms = this.delay) {
    clearTimeout(this.timer);
    if (this.items.some((i) => !i.block)) this.timer = setTimeout(() => this.flush(), ms);
  }
  overlay(employee, date, fields) {
    const v = { ...fields };
    for (const i of this.items)
      if (i.employee === employee && i.date === date) Object.assign(v, i.patch);
    return v;
  }
  edit(employee, date, field, value, original, reason = '') {
    let item = this.items.filter((i) => i.employee === employee && i.date === date).at(-1);
    if (!item || item.frozen || item.block || item.reason !== reason) {
      item = {
        request: this.uid(),
        employee,
        date,
        patch: {},
        base: {},
        reason,
        freezeAt: 0,
        retries: 0
      };
      this.items.push(item);
    }
    if (!Object.hasOwn(item.base, field)) item.base[field] = original;
    item.patch[field] = value;
    item.freezeAt = this.now() + this.delay;
    if (value === item.base[field]) {
      delete item.base[field];
      delete item.patch[field];
    }
    if (!Object.keys(item.patch).length) this.items = this.items.filter((i) => i !== item);
    this.persist();
    this.schedule();
  }
  async flush(force = false) {
    if (this.running) return;
    this.running = true;
    this.changed();
    try {
      const waiting = new Set();
      for (const item of [...this.items]) {
        const key = item.employee + '/' + item.date;
        if (waiting.has(key)) continue;
        if (item.block || (!force && item.freezeAt > this.now())) {
          waiting.add(key);
          continue;
        }
        item.frozen = true;
        this.persist();
        try {
          const r = await this.send({
            employee: item.employee,
            date: item.date,
            request: item.request,
            patch: { ...item.patch },
            base: { ...item.base },
            reason: item.reason
          });
          if (r.conflict) {
            item.block = 'conflict';
            item.server = r.entry?.fields || {};
            item.conflicts = r.fields;
            waiting.add(key);
          } else {
            this.items = this.items.filter((i) => i !== item);
            this.lastSaved = new Date(this.now()).toISOString();
            this.accepted(item, r.entry, r.traces);
          }
        } catch (e) {
          if (
            [
              'invalid',
              'reason',
              'forbidden',
              'configuration',
              'setup',
              'conflict',
              'restored'
            ].includes(e.code)
          ) {
            item.block = e.code;
            item.message = e.message;
          } else {
            item.retries++;
            item.message = e.message;
            item.freezeAt = this.now() + Math.min(30000, 1000 * Math.pow(2, Math.min(item.retries, 5)));
          }
          waiting.add(key);
        }
        this.persist();
      }
    } finally {
      this.running = false;
      this.changed();
      const seen = new Set(),
        next = [];
      for (const i of this.items) {
        const k = i.employee + '/' + i.date;
        if (seen.has(k)) continue;
        seen.add(k);
        if (!i.block) next.push(i.freezeAt);
      }
      if (next.length) this.schedule(Math.max(30, Math.min(...next) - this.now()));
    }
  }
  resolve(id, keep) {
    const i = this.items.find((x) => x.request === id);
    if (!i) return;
    if (i.block === 'conflict' && i.server) {
      for (const f of i.conflicts || Object.keys(i.patch)) {
        if (keep) i.base[f] = i.server[f] ?? '';
        else {
          delete i.patch[f];
          delete i.base[f];
        }
      }
      if (!Object.keys(i.patch).length) this.items = this.items.filter((x) => x !== i);
      else {
        i.request = this.uid();
        delete i.block;
        delete i.frozen;
        delete i.message;
        i.retries = 0;
        i.freezeAt = 0;
      }
    } else if (!keep) this.items = this.items.filter((x) => x !== i);
    else {
      delete i.block;
      i.freezeAt = 0;
    }
    this.persist();
    this.schedule(0);
  }
}
