'use strict';

function restoreLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) problem_('busy', 'Another backup operation is finishing. Please try again.');
  try {
    return work();
  } finally {
    lock.releaseLock();
  }
}
function canonicalBackup_(ctx, m) {
  if (
    !m ||
    m.schema !== 1 ||
    m.project !== ctx.project ||
    typeof m.snapshot !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(m.snapshot) ||
    !Number.isFinite(Date.parse(m.snapshot)) ||
    !Array.isArray(m.parts) ||
    m.parts.length < BACKUP_COLLECTIONS_.length ||
    m.parts.length > 10000
  )
    problem_('invalid', 'Choose a complete Rubaroo Timesheet backup from this project.');
  let total = 0,
    group = -1;
  const parts = m.parts.map((p, i) => {
    const index = BACKUP_COLLECTIONS_.indexOf(p.collection);
    if (
      index < 0 ||
      index < group ||
      index > group + 1 ||
      p.name !== 'part-' + String(i).padStart(5, '0') + '.json.gz' ||
      !/^[a-f0-9]{64}$/.test(p.sha) ||
      !Number.isInteger(p.count) ||
      p.count < 0 ||
      p.count > 100
    )
      problem_('invalid', 'The backup manifest contains an invalid part.');
    total += p.count;
    group = index;
    return { name: p.name, sha: p.sha, count: p.count, collection: p.collection };
  });
  if (total !== m.count || group !== BACKUP_COLLECTIONS_.length - 1)
    problem_('invalid', 'The backup record counts do not match.');
  return { schema: 1, project: ctx.project, snapshot: m.snapshot, count: total, parts };
}
function backupSignature_(manifest, alreadyLocked = false) {
  const prop = PropertiesService.getScriptProperties();
  let secret = prop.getProperty('BACKUP_SIGNING_KEY');
  if (!secret) {
    const create = () => {
      secret = prop.getProperty('BACKUP_SIGNING_KEY') || Utilities.getUuid() + Utilities.getUuid();
      prop.setProperty('BACKUP_SIGNING_KEY', secret);
    };
    if (alreadyLocked) create();
    else restoreLock_(create);
  }
  return Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(JSON.stringify(manifest), secret)
  );
}
function archivedManifest_(folder) {
  const it = folder.getFilesByName('manifest.json');
  return it.hasNext() ? JSON.parse(it.next().getBlob().getDataAsString()) : null;
}
function backupRoot_(ctx) {
  if (!ctx.backupFolder) problem_('setup', 'The backup folder has not been configured.');
  return DriveApp.getFolderById(ctx.backupFolder);
}
function backupChild_(ctx, id) {
  if (typeof id !== 'string' || !/^[\w-]{1,180}$/.test(id))
    problem_('invalid', 'Choose a backup from the list.');
  const folder = DriveApp.getFolderById(id);
  const parents = folder.getParents();
  while (parents.hasNext()) if (parents.next().getId() === ctx.backupFolder) return folder;
  problem_('forbidden', 'Choose a backup from the Rubaroo backup folder.');
}
function listBackups_(ctx, a) {
  const root = backupRoot_(ctx);
  const folders = a.cursor ? DriveApp.continueFolderIterator(String(a.cursor)) : root.getFolders();
  const items = [],
    latest = ctx.db.get('ops/backup')?.value;
  if (!a.cursor && latest)
    items.push({ id: latest.folder, snapshot: latest.snapshot, count: latest.count });
  for (let scanned = 0; folders.hasNext() && scanned < 12; scanned++) {
    const folder = folders.next(),
      id = folder.getId();
    if (id === latest?.folder || !folder.getName().startsWith('Timesheet ')) continue;
    if (a.cursor) backupChild_(ctx, id);
    const m = archivedManifest_(folder);
    if (m && m.project === ctx.project && m.schema === 1)
      items.push({ id, snapshot: m.snapshot, count: m.count });
  }
  items.sort((x, y) => y.snapshot.localeCompare(x.snapshot));
  return {
    items,
    cursor: folders.hasNext() ? folders.getContinuationToken() : '',
    url: 'https://drive.google.com/drive/folders/' + encodeURIComponent(ctx.backupFolder)
  };
}
function backupFiles_(ctx, a) {
  const folder = backupChild_(ctx, a.folder),
    raw = archivedManifest_(folder);
  const m = canonicalBackup_(ctx, raw);
  if (a.offset === undefined) return { ...m, signature: backupSignature_(m) };
  const offset = integer_(a.offset, 0, m.parts.length - 1, 'backup part');
  const files = [];
  let size = 0;
  for (let i = offset; i < m.parts.length && files.length < 10 && size < 1500000; i++) {
    const part = m.parts[i];
    const matching = folder.getFilesByName(part.name);
    if (!matching.hasNext()) problem_('invalid', 'A backup file is missing from Drive.');
    const bytes = matching.next().getBlob().getBytes();
    size += bytes.length;
    files.push({ name: part.name, bytes: Utilities.base64Encode(bytes) });
  }
  return files;
}
function trustedBackup_(ctx, raw) {
  const m = canonicalBackup_(ctx, raw);
  if (raw.signature && raw.signature === backupSignature_(m)) return m;
  // Nightly copies made before signing was introduced can be matched to their original Drive manifest.
  const folders = backupRoot_(ctx).getFoldersByName(
    'Timesheet ' + indiaTimestamp_(m.snapshot).replace(/:/g, '-')
  );
  while (folders.hasNext()) {
    const original = archivedManifest_(folders.next());
    if (original && JSON.stringify(canonicalBackup_(ctx, original)) === JSON.stringify(m)) return m;
  }
  problem_('invalid', 'This file could not be verified as a Rubaroo backup.');
}
function restoreInfo_(job, ctx) {
  if (!job) return null;
  const j = job.value;
  return {
    id: j.id,
    snapshot: j.snapshot,
    count: j.count,
    next: j.next,
    parts: j.parts,
    verified: j.verified,
    counts: j.counts,
    by: j.by,
    state: j.id === ctx.generation ? 'complete' : j.state
  };
}
function beginUpload_(ctx, actor, raw) {
  const m = trustedBackup_(ctx, raw),
    fingerprint = ctx.hash(JSON.stringify(m));
  const old = ctx.db.get('system/restore'),
    status = restoreInfo_(old, ctx);
  if (old && ['uploading', 'ready'].includes(status.state)) {
    if (old.value.fingerprint === fingerprint && old.value.base === (ctx.generation || ''))
      return status;
    problem_('conflict', 'Discard the current upload before choosing another backup.');
  }
  const id = Utilities.getUuid().replace(/-/g, ''),
    counts = {};
  for (const p of m.parts) counts[p.collection] = (counts[p.collection] || 0) + p.count;
  const job = {
    id,
    base: ctx.generation || '',
    fingerprint,
    snapshot: m.snapshot,
    count: m.count,
    counts,
    parts: m.parts.length,
    by: actor.name,
    next: 0,
    verified: 0,
    state: 'uploading',
    lastPath: '',
    at: ctx.now()
  };
  ctx.db.commit([
    put_('system/restore', job, old),
    put_('system/manifest-' + id, { parts: m.parts }, null)
  ]);
  return restoreInfo_({ value: job }, ctx);
}
function uploadParts_(ctx, a) {
  const old = ctx.db.get('system/restore'),
    j = old?.value;
  if (
    !j ||
    j.id !== a.id ||
    j.base !== (ctx.generation || '') ||
    !['uploading', 'ready'].includes(j.state)
  )
    problem_('conflict', 'The selected upload has changed. Open Backup and restore again.');
  if (
    !Number.isInteger(a.offset) ||
    !Array.isArray(a.files) ||
    a.files.length < 1 ||
    a.files.length > 10 ||
    a.offset < 0 ||
    a.offset > j.next ||
    a.offset + a.files.length > j.parts
  )
    problem_('invalid', 'Choose the next backup part.');
  const manifest = ctx.db.get('system/manifest-' + j.id).value.parts;
  const stage = firestore_(ctx.project, j.id, true);
  let progress = old;
  for (let offset = j.next; offset < a.offset + a.files.length; offset++) {
    const meta = manifest[offset],
      file = a.files[offset - a.offset];
    if (typeof file !== 'string' || file.length > 18000000)
      problem_('invalid', 'The backup part is too large.');
    const bytes = Utilities.base64Decode(file);
    const len = bytes.length;
    if (
      len < 18 ||
      (bytes[0] & 255) !== 31 ||
      (bytes[1] & 255) !== 139 ||
      (bytes[len - 4] & 255) +
        (bytes[len - 3] & 255) * 256 +
        (bytes[len - 2] & 255) * 65536 +
        (bytes[len - 1] & 255) * 16777216 >
        32000000
    )
      problem_('invalid', 'Invalid compressed backup part.');
    const json = Utilities.ungzip(Utilities.newBlob(bytes, 'application/x-gzip')).getDataAsString();
    if (jsonHash_(json) !== meta.sha) problem_('invalid', 'The checksum failed for ' + meta.name + '.');
    const docs = JSON.parse(json);
    if (!Array.isArray(docs) || docs.length !== meta.count)
      problem_('invalid', 'The backup part has an incorrect record count.');
    let last =
      offset && manifest[offset - 1].collection === meta.collection ? progress.value.lastPath : '';
    for (const d of docs) {
      if (
        typeof d.path !== 'string' ||
        !d.path.startsWith(meta.collection + '/') ||
        !/^[^/]+\/[^/]+$/.test(d.path) ||
        d.path <= last ||
        !d.value ||
        typeof d.value !== 'object' ||
        Array.isArray(d.value)
      )
        problem_('invalid', 'The backup contains an invalid or duplicate record.');
      last = d.path;
    }
    const paths = docs.map((d) => d.path),
      existing = stage.many(paths),
      writes = [];
    for (const d of docs) {
      if (!existing[d.path]) writes.push(put_(d.path, d.value, null));
      else if (!equalObjects_(existing[d.path].value, d.value))
        problem_('invalid', 'The staged record differs from the backup.');
    }
    stage.commit(writes);
    const saved = stage.many(paths);
    if (docs.some((d) => !equalObjects_(d.value, saved[d.path]?.value)))
      problem_('invalid', 'A restored record could not be verified.');
    const value = {
      ...progress.value,
      lastPath: last,
      next: offset + 1,
      verified: progress.value.verified + docs.length,
      state: offset + 1 === j.parts ? 'ready' : 'uploading'
    };
    ctx.db.commit([put_('system/restore', value, progress)]);
    progress = ctx.db.get('system/restore');
    if (progress.value.id !== j.id || !['uploading', 'ready'].includes(progress.value.state))
      problem_('conflict', 'The upload was discarded.');
  }
  return restoreInfo_(progress, ctx);
}
function finishUpload_(ctx, actor, a) {
  return restoreLock_(() => {
    const old = ctx.db.get('system/restore'),
      job = old?.value;
    if (!job || job.id !== a.id) problem_('conflict', 'The selected upload has changed.');
    const prop = PropertiesService.getScriptProperties(),
      active = prop.getProperty('ACTIVE_GENERATION') || '';
    if (active === job.id && a.confirm === true) return { generation: active };
    if (active !== job.base || !['uploading', 'ready'].includes(job.state))
      problem_('conflict', 'The current restore has changed.');
    if (a.confirm !== true) {
      ctx.db.commit([
        put_('system/restore', { ...job, state: 'discarded' }, old),
        put_('system/cleanup-' + job.id, { generation: job.id, part: 0, state: 'queued' }, null)
      ]);
      prop.setProperty('RESTORE_CLEANUP', '1');
      return { discarded: true };
    }
    if (job.state !== 'ready' || job.verified !== job.count)
      problem_('invalid', 'Upload and verify every part before restoring.');
    const stage = firestore_(ctx.project, job.id, true);
    const current = ctx.db.get('config/roster').value.people,
      roster = stage.get('config/roster'),
      policy = stage.get('config/policy');
    if (!roster || !policy || !Array.isArray(roster.value.people) || !policy.value.versions?.length)
      problem_('invalid', 'The backup is missing staff or policy information.');
    const latestActor = current.find((p) => p.id === actor.id && p.email === actor.email && p.active);
    if (!latestActor || !hr_(latestActor)) problem_('forbidden', 'HR access is required to restore.');
    const past = new Map(roster.value.people.map((p) => [p.id, p]));
    const people = current.map((p) => {
      const prior = past.get(p.id);
      past.delete(p.id);
      return prior
        ? {
            ...prior,
            id: p.id,
            email: p.email,
            role: p.role,
            active: p.active,
            hasTimesheet: p.hasTimesheet !== false,
            revision: Math.max(prior.revision || 0, p.revision || 0) + 1
          }
        : p;
    });
    for (const p of past.values()) people.push({ ...p, active: false, role: 'staff' });
    for (const p of people) balance_(p, policy.value, getBooks_(stage, p.id).books, ctx.today());
    const audit = 'audit/restore-' + job.id;
    stage.commit([
      put_('config/roster', { ...roster.value, people }, roster),
      put_(
        audit,
        {
          kind: 'restore',
          actor: actor.id,
          employee: actor.id,
          at: ctx.now(),
          snapshot: job.snapshot,
          records: job.count
        },
        stage.get(audit)
      )
    ]);
    // A single pointer change publishes the fully verified dataset. The previous dataset remains available.
    const previous = prop.getProperty('PREVIOUS_GENERATION');
    if (previous && previous !== active && previous !== job.id) {
      const path = 'system/cleanup-' + previous;
      ctx.db.commit([put_(path, { generation: previous, part: 0, state: 'queued' }, ctx.db.get(path))]);
      prop.setProperty('RESTORE_CLEANUP', '1');
    }
    prop.setProperty('PREVIOUS_GENERATION', active);
    prop.setProperty('ACTIVE_GENERATION', job.id);
    return { generation: job.id };
  });
}
function tidyRestore_(ctx) {
  const job = ctx.db.where('system', 'state', 'queued', 1)[0];
  if (!job) {
    restoreLock_(() => {
      if (!ctx.db.where('system', 'state', 'queued', 1).length)
        PropertiesService.getScriptProperties().deleteProperty('RESTORE_CLEANUP');
    });
    return;
  }
  if (!job.path.startsWith('system/cleanup-')) return;
  restoreLock_(() => {
    const j = job.value,
      prop = PropertiesService.getScriptProperties();
    if (
      !/^[a-f0-9]{32}$/.test(j.generation) ||
      [prop.getProperty('ACTIVE_GENERATION'), prop.getProperty('PREVIOUS_GENERATION')].includes(
        j.generation
      )
    )
      return;
    const stage = firestore_(ctx.project, j.generation, true);
    let part = j.part;
    while (part < BACKUP_COLLECTIONS_.length) {
      const { rows, next } = stage.page(BACKUP_COLLECTIONS_[part], '', '', 75);
      if (rows.length) stage.remove(rows);
      if (!next) part++;
      if (rows.length) break;
    }
    if (part === BACKUP_COLLECTIONS_.length) {
      const manifest = ctx.db.get('system/manifest-' + j.generation);
      if (manifest) ctx.db.remove([manifest]);
    }
    ctx.db.commit([
      put_(
        job.path,
        { ...j, part, state: part === BACKUP_COLLECTIONS_.length ? 'cleared' : 'queued' },
        job
      )
    ]);
  });
}
