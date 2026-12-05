'use strict';

const BACKUP_COLLECTIONS_ = ['config', 'entries', 'books', 'audit', 'mail', 'imports', 'legacyValues'];
function jsonHash_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map((b) => ('0' + ((b + 256) % 256).toString(16)).slice(-2))
    .join('');
}
function startBackup_() {
  try {
    ensureFinancialYear_(runtime_());
  } finally {
    backupPart_(true);
  }
}
function backUpTimesheet() {
  ownerContext_();
  startBackup_();
}
function continueBackup_() {
  backupPart_(false);
}
function backupPart_(start) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const ctx = runtime_(),
      prop = PropertiesService.getScriptProperties(),
      begin = Date.now();
    let state = JSON.parse(prop.getProperty('BACKUP_PROGRESS') || 'null');
    if (state && Date.now() - Date.parse(state.snapshot) > 55 * 60000) {
      prop.deleteProperty('BACKUP_PROGRESS');
      state = null;
      start = true;
    }
    if (!state) {
      if (!start) return;
      const snapshot = ctx.db.snapshotTime(),
        folder = DriveApp.getFolderById(ctx.backupFolder).createFolder(
          'Timesheet ' + indiaTimestamp_(snapshot).replace(/:/g, '-')
        );
      state = {
        folder: folder.getId(),
        generation: ctx.generation || '',
        snapshot,
        index: 0,
        token: '',
        part: 0,
        count: 0
      };
      prop.setProperty('BACKUP_PROGRESS', JSON.stringify(state));
    }
    const folder = DriveApp.getFolderById(state.folder);
    const source =
      (state.generation || '') === (ctx.generation || '')
        ? ctx.db
        : firestore_(ctx.project, state.generation || '');
    while (state.index < BACKUP_COLLECTIONS_.length && Date.now() - begin < 210000) {
      const collection = BACKUP_COLLECTIONS_[state.index],
        page = source.page(
          collection,
          state.token,
          state.snapshot,
          collection === 'legacyValues' ? 8 : 100
        );
      const name = 'part-' + String(state.part).padStart(5, '0') + '.json.gz';
      const json = JSON.stringify(page.rows.map((r) => ({ path: r.path, value: r.value }))),
        sha = jsonHash_(json);
      const sameName = folder.getFilesByName(name);
      let file;
      if (sameName.hasNext()) {
        file = sameName.next();
        if (jsonHash_(Utilities.ungzip(file.getBlob()).getDataAsString()) !== sha)
          throw Error('Backup part checksum differs.');
      } else file = folder.createFile(Utilities.gzip(Utilities.newBlob(json, 'application/json'), name));
      file.setDescription(JSON.stringify({ name, sha, count: page.rows.length, collection }));
      state.part++;
      state.count += page.rows.length;
      state.token = page.next;
      if (!state.token) state.index++;
      prop.setProperty('BACKUP_PROGRESS', JSON.stringify(state));
    }
    if (state.index === BACKUP_COLLECTIONS_.length) {
      const files = folder.getFiles(),
        parts = [];
      while (files.hasNext()) {
        const f = files.next();
        if (f.getName().endsWith('.json.gz'))
          parts.push({ ...JSON.parse(f.getDescription()), id: f.getId() });
      }
      parts.sort((x, y) => x.name.localeCompare(y.name));
      if (parts.length !== state.part || parts.reduce((n, p) => n + p.count, 0) !== state.count)
        throw Error('Backup count mismatch.');
      if (!folder.getFilesByName('manifest.json').hasNext())
        folder.createFile(
          'manifest.json',
          JSON.stringify({
            schema: 1,
            project: ctx.project,
            snapshot: state.snapshot,
            count: state.count,
            parts,
            signature: backupSignature_(
              canonicalBackup_(ctx, {
                schema: 1,
                project: ctx.project,
                snapshot: state.snapshot,
                count: state.count,
                parts
              }),
              true
            )
          }),
          MimeType.PLAIN_TEXT
        );
      const old = ctx.db.get('ops/backup');
      ctx.db.commit([
        put_(
          'ops/backup',
          { completed: ctx.now(), folder: state.folder, snapshot: state.snapshot, count: state.count },
          old
        )
      ]);
      prop.deleteProperty('BACKUP_PROGRESS');
    }
  } finally {
    lock.releaseLock();
  }
}
function verifyTimesheetRestore() {
  const ctx = ownerContext_(),
    prop = PropertiesService.getScriptProperties(),
    target = prop.getProperty('RESTORE_PROJECT_ID');
  if (!target || target === ctx.project)
    throw Error('Choose a separate, empty test project and run as the owner.');
  const db = firestore_(target),
    latest = ctx.db.get('ops/backup');
  if (!latest) throw Error('A completed Drive backup is required.');
  const progress = JSON.parse(prop.getProperty('RESTORE_PROGRESS') || 'null');
  const folder = DriveApp.getFolderById(progress?.folder || latest.value.folder);
  const manifest = JSON.parse(folder.getFilesByName('manifest.json').next().getBlob().getDataAsString());
  if (manifest.project !== ctx.project || manifest.schema !== 1) throw Error('Unknown backup manifest.');
  if (progress && progress.target !== target) throw Error('The restore target changed.');
  const fence = db.get('ops/restoreFence');
  if (!fence) {
    for (const c of BACKUP_COLLECTIONS_)
      if (db.page(c, '', '', 1).rows.length) throw Error('The restore target must be empty.');
    db.commit([
      put_(
        'ops/restoreFence',
        { source: ctx.project, snapshot: manifest.snapshot, mailDisabled: true },
        null
      )
    ]);
  } else if (fence.value.snapshot !== manifest.snapshot)
    throw Error('Use a fresh test project for this backup.');
  const state = progress || { target, folder: folder.getId(), part: 0, verified: 0 },
    begin = Date.now();
  while (state.part < manifest.parts.length && Date.now() - begin < 205000) {
    const p = manifest.parts[state.part],
      json = Utilities.ungzip(DriveApp.getFileById(p.id).getBlob()).getDataAsString();
    if (jsonHash_(json) !== p.sha) throw Error('Restore checksum mismatch.');
    const docs = JSON.parse(json);
    if (docs.length !== p.count) throw Error('Restore part count mismatch.');
    const writes = [],
      paths = docs.map((d) => d.path),
      before = db.many(paths);
    for (const d of docs) {
      if (!d.path.startsWith(p.collection + '/') || !BACKUP_COLLECTIONS_.includes(p.collection))
        throw Error('Invalid document path in backup.');
      const existing = before[d.path];
      if (existing) {
        if (!equalObjects_(d.value, existing.value)) throw Error('Restore target differs.');
      } else writes.push(put_(d.path, d.value, null));
    }
    db.commit(writes);
    const verified = db.many(paths);
    for (const d of docs)
      if (!equalObjects_(d.value, verified[d.path]?.value))
        throw Error('Restored record differs from original.');
    state.part++;
    state.verified += docs.length;
    prop.setProperty('RESTORE_PROGRESS', JSON.stringify(state));
  }
  if (state.part === manifest.parts.length) {
    if (state.verified !== manifest.count) throw Error('Restore total differs.');
    const r = db.get('config/roster'),
      p = db.get('config/policy');
    if (!r || !p) throw Error('Restored access or policy data is missing.');
    const date = Utilities.formatDate(new Date(manifest.snapshot), INDIA_ZONE_, 'yyyy-MM-dd');
    for (const person of r.value.people) balance_(person, p.value, getBooks_(db, person.id).books, date);
    prop.deleteProperty('RESTORE_PROGRESS');
    console.info('Verified restored documents: ' + state.verified);
  } else console.info('Run verifyTimesheetRestore again to continue.');
}
