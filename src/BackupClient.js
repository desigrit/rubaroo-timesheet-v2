let backupPage,
  restoreTransfer = false,
  backupTransfer = false;
function backupProgress(text) {
  const label = $('#backup-progress');
  if (label) label.textContent = text;
}
function backupError(error) {
  backupProgress(error.message || 'Please try again.');
  announce(error.message || 'Please try again.');
}
async function renderBackupList(opener, more = false) {
  if (!more) {
    backupPage = { items: [], cursor: '' };
    modal('Nightly backups', '<p id="backup-progress" role="status">Loading backups…</p>', opener);
  }
  const page = await api('backups', { cursor: backupPage.cursor });
  if (!dialog.open || $('#dialog-title').textContent !== 'Nightly backups') return;
  backupPage.items.push(...page.items);
  backupPage.cursor = page.cursor;
  const sorted = backupPage.items.slice().sort((a, b) => b.snapshot.localeCompare(a.snapshot));
  const list = sorted
    .map(
      (r) =>
        `<li><span><strong>${esc(indiaTimestamp_(r.snapshot))}</strong><small>${Number(r.count).toLocaleString('en-IN')} records</small></span><button type="button" data-admin="backup-download" data-folder="${esc(r.id)}" aria-label="Download backup from ${esc(indiaTimestamp_(r.snapshot))}">Download ZIP</button></li>`
    )
    .join('');
  $('#dialog-body').innerHTML =
    (list ? '<ul class="backup-list">' + list + '</ul>' : '<p>No completed backups were found.</p>') +
    (page.cursor ? '<button type="button" data-admin="backup-more">Show more backups</button>' : '') +
    '<p id="backup-progress" role="status"></p>';
}
function encodePart(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 24576)
    result += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
  return result;
}
async function downloadBackup(folder) {
  if (backupTransfer) return;
  backupTransfer = true;
  try {
    backupProgress('Preparing backup…');
    const m = await api('backupFiles', { folder }),
      files = { 'manifest.json': fflate.strToU8(JSON.stringify(m)) };
    for (let offset = 0; offset < m.parts.length; ) {
      backupProgress('Downloading files ' + (offset + 1) + ' of ' + m.parts.length + '…');
      const batch = await api('backupFiles', { folder, offset });
      if (!batch.length) throw Error('A backup file could not be downloaded.');
      for (const p of batch) files[p.name] = Uint8Array.from(atob(p.bytes), (ch) => ch.charCodeAt(0));
      offset += batch.length;
    }
    const stamp = m.snapshot.replace(/:/g, '-');
    downloadBytes(
      'Rubaroo Timesheet ' + stamp + '.zip',
      fflate.zipSync(files, { level: 0 }),
      'application/zip',
      dialog.open && $('#dialog-title').textContent === 'Nightly backups' ? $('#backup-progress') : null,
      'Download the backup ZIP'
    );
  } finally {
    backupTransfer = false;
  }
}
function restoreForm(job) {
  const ready = job?.state === 'ready',
    pending = job?.state === 'uploading';
  const detail =
    ready || pending
      ? `<h3>${esc(indiaTimestamp_(job.snapshot))}</h3><p>${Number(job.verified).toLocaleString('en-IN')} of ${Number(job.count).toLocaleString('en-IN')} records verified.</p>`
      : '';
  const discard =
    ready || pending
      ? `<button type="button" data-admin="backup-discard" data-job="${esc(job.id)}">Discard upload</button>`
      : '';
  const counts = ready
    ? `<p>${Number(job.counts.entries || 0).toLocaleString('en-IN')} timesheet entries · ${Number(job.counts.books || 0).toLocaleString('en-IN')} annual leave ledgers</p>`
    : '';
  $('#dialog-body').innerHTML =
    '<div id="restore-form">' +
    detail +
    counts +
    (ready
      ? `<p>Restoring replaces timesheets, leave balances, policies and source records with this copy. Entries made after the backup will leave the live calendar. Current staff permissions and email delivery history are preserved.</p><div class="backup-actions"><button type="button" class="primary" data-admin="backup-confirm" data-job="${esc(job.id)}">Restore live timesheets</button>${discard}</div>`
      : '<p>' +
        (pending
          ? 'Select the same ZIP to resume verification.'
          : 'Choose a ZIP from Nightly backups or the Rubaroo backup folder. You can review the verified records before restoring.') +
        '</p><label class="field">Backup ZIP file<input type="file" id="restore-file" accept=".zip,application/zip"></label>' +
        discard) +
    '<p id="backup-progress" role="status" aria-live="polite"></p></div>';
}
async function stageRestore(file) {
  if (!file || restoreTransfer) return;
  restoreTransfer = true;
  try {
    backupProgress('Reading backup…');
    if (file.size > 150 * 1024 * 1024) throw Error('Choose a backup ZIP smaller than 150 MB.');
    let total = 0;
    const files = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (item) => {
        if (!/^(?:[^/]+\/)?(?:manifest\.json|part-\d{5}\.json\.gz)$/.test(item.name)) return false;
        total += item.originalSize;
        if (item.originalSize > 14 * 1024 * 1024 || total > 150 * 1024 * 1024)
          throw Error('The backup exceeds the upload limit.');
        return true;
      }
    });
    const manifests = Object.keys(files).filter((name) => name.split('/').pop() === 'manifest.json');
    if (manifests.length !== 1)
      throw Error('Choose one complete backup folder as a ZIP, including its manifest.');
    const path = manifests[0],
      prefix = path.slice(0, -'manifest.json'.length);
    const m = JSON.parse(fflate.strFromU8(files[path]));
    if (!Array.isArray(m.parts) || m.parts.some((p) => !files[prefix + p.name]))
      throw Error('The ZIP is missing a backup part.');
    let job = await api('restoreBegin', { manifest: m });
    while (job.next < job.parts) {
      backupProgress('Verifying records · ' + job.next + ' of ' + job.parts + ' files complete');
      const batch = [];
      let size = 0;
      for (let i = job.next; i < job.parts && batch.length < 8 && size < 600000; i++) {
        const bytes = files[prefix + m.parts[i].name];
        size += bytes.length;
        batch.push(encodePart(bytes));
      }
      job = await api('restoreUpload', { id: job.id, offset: job.next, files: batch });
    }
    if (dialog.open && $('#restore-form')) restoreForm(job);
    else announce('The backup is verified. Open Restore backup to review it.');
  } catch (error) {
    if (dialog.open && $('#restore-form')) {
      try {
        restoreForm(await api('restoreStatus'));
      } catch {}
    }
    backupError(error);
  } finally {
    restoreTransfer = false;
    if ($('#restore-file')) $('#restore-file').value = '';
  }
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'restore-file') stageRestore(e.target.files[0]);
});
async function backupAction(action, el) {
  try {
    if (action === 'backup-list' || action === 'backup-more')
      return await renderBackupList(el, action === 'backup-more');
    if (action === 'backup-download') return await downloadBackup(el.dataset.folder);
    if (action === 'backup-restore') {
      modal('Restore backup', '<p id="backup-progress" role="status">Opening restore…</p>', el);
      const status = await api('restoreStatus');
      if (dialog.open && $('#dialog-title').textContent === 'Restore backup') restoreForm(status);
    } else if (action === 'backup-discard') {
      await api('restoreFinish', { id: el.dataset.job, confirm: false });
      restoreForm(null);
      backupProgress('Upload discarded.');
    } else if (action === 'backup-confirm') {
      backupProgress('Restoring the verified backup…');
      await api('restoreFinish', { id: el.dataset.job, confirm: true });
      invalidateMonths();
      modal(
        'Timesheet restored',
        '<p>The restored records are now live.</p><a class="primary" href="' +
          esc(S.appUrl) +
          '" target="_top">Open restored timesheet</a>'
      );
    }
  } catch (error) {
    backupError(error);
  }
}
