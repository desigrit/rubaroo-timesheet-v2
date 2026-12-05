import { createHash, createHmac, randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { harness, lib, MemoryStore } from './harness.mjs';

export function platform(date) {
  const { ctx, db, call } = harness(date),
    props = new Map(),
    files = new Map(),
    dirs = new Map(),
    testDb = new MemoryStore(),
    deliveries = [];
  let n = 0;
  const blob = (b) => ({
    b: Buffer.from(b),
    getBytes() {
      return [...this.b];
    },
    getDataAsString() {
      return this.b.toString();
    }
  });
  const iter = (list) => {
    let i = 0;
    return { hasNext: () => i < list.length, next: () => list[i++] };
  };
  function folder(name, parent) {
    const children = [],
      subfolders = [],
      id = 'dir' + ++n;
    const f = {
      getId: () => id,
      getName: () => name || id,
      getParents: () => iter(parent ? [parent] : []),
      getFolders: () => iter(subfolders),
      getFoldersByName: (title) => iter(subfolders.filter((x) => x.getName() === title)),
      createFolder: (title) => {
        const dir = folder(title, f);
        subfolders.push(dir);
        return dir;
      },
      getFiles: () => iter(children),
      getFilesByName: (name) => iter(children.filter((x) => x.getName() === name)),
      createFile(first, content) {
        const name = typeof first === 'string' ? first : first.name;
        const data = typeof first === 'string' ? blob(content) : first;
        const id = 'file' + ++n;
        let desc = '';
        const file = {
          getId: () => id,
          getName: () => name,
          getBlob: () => data,
          setDescription: (s) => {
            desc = s;
          },
          getDescription: () => desc
        };
        files.set(id, file);
        children.push(file);
        return file;
      }
    };
    dirs.set(id, f);
    return f;
  }
  const root = folder();
  const sheetFiles = new Map();
  ctx.sheetExport = {
    lock: () => ({ tryLock: () => true, releaseLock: () => {} }),
    find: (key) => sheetFiles.get(key),
    create(key, title) {
      const file = { id: 'sheet-' + randomUUID(), title, appProperties: {}, writers: new Set() };
      sheetFiles.set(key, file);
      return file;
    },
    fill(id, report, key) {
      const file = sheetFiles.get(key);
      if (file.id !== id) throw Error('Wrong export file');
      file.requests = lib.nativeSheetRequests_(report, 142);
      file.appProperties.prepared = 'yes';
    },
    share(id, email) {
      [...sheetFiles.values()].find((f) => f.id === id).writers.add(email);
    }
  };
  ctx.backupFolder = root.getId();
  db.snapshotTime = ctx.now;
  lib.firestore_ = (project, generation, staging) =>
    project === ctx.project ? (generation ? new MemoryStore(db, generation, staging) : db) : testDb;
  lib.runtime_ = () => ({
    ...ctx,
    generation: props.get('ACTIVE_GENERATION') || '',
    db: lib.firestore_(ctx.project, props.get('ACTIVE_GENERATION'))
  });
  const ownerUser = () => ({ getEmail: () => ctx.owner });
  lib.Session = { getActiveUser: ownerUser, getEffectiveUser: ownerUser };
  lib.DriveApp = { getFolderById: (id) => dirs.get(id), getFileById: (id) => files.get(id) };
  lib.PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k) => props.get(k),
      setProperty: (k, v) => props.set(k, v),
      deleteProperty: (k) => props.delete(k)
    })
  };
  lib.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };
  lib.Utilities = {
    getUuid: randomUUID,
    base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64url'),
    computeHmacSha256Signature: (s, k) => [...createHmac('sha256', k).update(s).digest()],
    base64Encode: (b) => Buffer.from(b).toString('base64'),
    base64Decode: (s) => [...Buffer.from(s, 'base64')],
    formatDate: (date, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(date),
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest: (_, s) => [...createHash('sha256').update(s).digest()],
    newBlob: (s, type, name) => Object.assign(blob(s), { name }),
    gzip: (b, name) => Object.assign(blob(gzipSync(b.b)), { name }),
    ungzip: (b) => blob(gunzipSync(b.b))
  };
  lib.MimeType = { PLAIN_TEXT: 'text/plain' };
  lib.MailApp = { getRemainingDailyQuota: () => 1500, sendEmail: (m) => deliveries.push(m) };
  return { ctx, db, call, props, files, dirs, testDb, deliveries, sheetFiles };
}
