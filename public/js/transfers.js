/* Local-Link — file queue (drag & drop / picker), per-file rows, transfer progress.
 * Simulated transfers are never reported as successful: they end in a distinct
 * "Simulated · not sent" state (see LL.transport.simulated). */
(function (LL) {
  'use strict';
  const { $, bus, esc, icon, formatBytes, fileInfo, uid, plural } = LL.util;

  const MAX_FILES = 50;
  const state = { files: [], sending: false, ctrl: null, queue: [], device: null };
  const rows = new Map();
  let el = {};

  function init() {
    el = {
      zone: $('#dropzone'), input: $('#file-input'), section: $('#files-section'), list: $('#file-list'),
      title: $('#files-title'), clear: $('#btn-clear'), send: $('#btn-send'), sendLabel: $('#btn-send-label'),
      sendIcon: $('#btn-send-icon'), hint: $('#send-hint'), overall: $('#overall'), overallLabel: $('#overall-label'),
      overallPct: $('#overall-pct'), overallTrack: $('#overall-track'), banner: $('#demo-banner'),
    };
    const syncBanner = () => { const n = LL.transport.notice; el.banner.hidden = !n; el.banner.querySelector('span').textContent = n; };
    syncBanner(); bus.on('transport:status', syncBanner);

    // Dropzone
    let depth = 0;
    el.zone.addEventListener('click', () => el.input.click());
    el.zone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.input.click(); }
    });
    el.input.addEventListener('change', () => { addFiles(Array.from(el.input.files)); el.input.value = ''; });
    el.zone.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; el.zone.classList.add('is-dragover'); });
    el.zone.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    el.zone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) el.zone.classList.remove('is-dragover'); });
    el.zone.addEventListener('drop', (e) => {
      e.preventDefault(); depth = 0; el.zone.classList.remove('is-dragover');
      const { files, folders } = extract(e.dataTransfer);
      addFiles(files, folders);
    });
    // A file dropped outside the zone must not make the browser navigate away
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    // List actions
    el.list.addEventListener('click', (e) => {
      const btn = e.target.closest('.file-remove');
      if (btn) removeFile(btn.closest('.file-item').dataset.id);
    });
    el.clear.addEventListener('click', clearAll);
    el.send.addEventListener('click', () => (state.sending ? cancel() : start()));

    bus.on('device:selected', syncSend);
    bus.on('connection:changed', syncSend);
    syncSend();
  }

  /* ---------- Adding files ---------- */
  const hasFiles = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []).includes('Files');
  const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

  function extract(dt) {
    const files = []; let folders = 0;
    if (dt.items && dt.items.length) {
      Array.from(dt.items).forEach((item) => {
        if (item.kind !== 'file') return;
        const entry = item.webkitGetAsEntry && item.webkitGetAsEntry();
        if (entry && entry.isDirectory) { folders++; return; }
        const f = item.getAsFile();
        if (f) files.push(f);
      });
    } else {
      files.push(...Array.from(dt.files));
    }
    return { files, folders };
  }

  function addFiles(list, folders = 0) {
    let added = 0; let dupes = 0; let empty = 0; let tooMany = false;
    const fresh = [];
    for (const f of list) {
      if (state.files.length >= MAX_FILES) { tooMany = true; break; }
      if (f.size === 0) { empty++; continue; }
      if (state.files.some((x) => sameFile(x.file, f))) { dupes++; continue; }
      const entry = { id: uid(), file: f, name: f.name, size: f.size, ...fileInfo(f), status: 'ready', progress: 0, error: null };
      state.files.push(entry); fresh.push(entry); added++;
    }

    el.section.hidden = false;
    fresh.forEach((f, i) => {
      const row = createRow(f, i); rows.set(f.id, row); el.list.appendChild(row.li); updateRow(f);
    });
    if (fresh.length) el.list.lastElementChild.scrollIntoView({ block: 'nearest', behavior: LL.ui.prefersReducedMotion() ? 'auto' : 'smooth' });

    if (added) LL.ui.toast({ type: 'success', message: `${plural(added, 'file', 'files')} added.` });
    const skipped = [];
    if (dupes) skipped.push(`${plural(dupes, 'duplicate', 'duplicates')}`);
    if (empty) skipped.push(`${plural(empty, 'empty file', 'empty files')}`);
    if (folders) skipped.push(`${plural(folders, 'folder', 'folders')} (folders are not supported yet)`);
    if (tooMany) skipped.push(`files beyond the ${MAX_FILES}-file limit`);
    if (skipped.length) LL.ui.toast({ type: added ? 'warning' : 'error', message: `Skipped: ${skipped.join(', ')}.`, duration: 6000 });
    syncSend();
  }

  /* ---------- Rows ---------- */
  function createRow(f, i) {
    const li = document.createElement('li');
    li.className = 'file-item'; li.dataset.id = f.id; li.style.setProperty('--i', Math.min(i, 8));
    li.innerHTML = `
      <span class="file-icon" data-kind="${f.kind}">${icon('file')}</span>
      <div class="file-info">
        <p class="file-name" title="${esc(f.name)}">${esc(f.name)}</p>
        <p class="file-meta">${formatBytes(f.size)} · ${esc(f.label)} · <span class="file-status"></span></p>
        <div class="file-progress" hidden>
          <div class="progress" role="progressbar" aria-label="Progress for ${esc(f.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="progress-bar"></span></div>
          <span class="file-pct">0%</span>
        </div>
      </div>
      <button type="button" class="icon-btn icon-btn--danger file-remove" aria-label="Remove ${esc(f.name)}">${icon('trash')}</button>`;
    return {
      li, status: $('.file-status', li), progress: $('.file-progress', li), track: $('.progress', li),
      pct: $('.file-pct', li), remove: $('.file-remove', li),
    };
  }

  function statusText(f) {
    switch (f.status) {
      case 'sending': return f.simulated ? 'Simulating…' : 'Sending…';
      case 'simulated': return 'Simulated · not sent';
      case 'done': return 'Sent';
      case 'error': return `Failed${f.error ? ': ' + f.error : ''}`;
      case 'canceled': return 'Canceled';
      default: return 'Ready';
    }
  }

  function updateRow(f) {
    const r = rows.get(f.id); if (!r) return;
    const pct = Math.round(f.progress);
    r.li.dataset.status = f.status;
    r.status.textContent = statusText(f);
    r.progress.hidden = f.status !== 'sending';
    r.track.style.setProperty('--p', pct / 100);
    r.track.setAttribute('aria-valuenow', pct);
    r.pct.textContent = `${pct}%`;
    r.remove.disabled = state.sending;
  }

  function removeFile(id) {
    if (state.sending) return;
    const r = rows.get(id); if (!r) return;
    state.files = state.files.filter((f) => f.id !== id);
    rows.delete(id);
    leave([r], () => { if (!state.files.length) el.section.hidden = true; });
    syncSend();
  }

  function clearAll() {
    if (state.sending || !state.files.length) return;
    const gone = Array.from(rows.values());
    state.files = []; rows.clear();
    leave(gone, () => { if (!state.files.length) el.section.hidden = true; });
    syncSend();
  }

  function leave(list, done) {
    list.forEach((r) => r.li.classList.add('is-leaving'));
    setTimeout(() => { list.forEach((r) => r.li.remove()); done && done(); }, LL.ui.wait(200));
  }

  /* ---------- Send / cancel ---------- */
  function syncSend() {
    if (!el.send) return;
    const dev = LL.devices.getSelected();
    const n = state.files.length;
    const online = navigator.onLine;

    const total = state.files.reduce((s, f) => s + f.size, 0);
    el.title.innerHTML = n ? `Files <small>· ${plural(n, 'file', 'files')}, ${formatBytes(total)}</small>` : 'Files';
    el.clear.disabled = state.sending;
    rows.forEach((r) => { r.remove.disabled = state.sending; });

    if (state.sending) {
      el.send.disabled = false; el.send.dataset.mode = 'cancel';
      el.sendLabel.textContent = 'Cancel transfer';
      el.sendIcon.setAttribute('href', '#i-x');
      el.hint.textContent = '';
      return;
    }
    el.send.dataset.mode = 'send';
    el.sendIcon.setAttribute('href', '#i-send');
    el.sendLabel.textContent = n && dev ? `Send ${plural(n, 'file', 'files')} to ${dev.name}` : 'Send files';
    el.send.disabled = !(n && dev && online);

    let hint = '';
    if (!online) hint = 'You are offline. Reconnect to send files.';
    else if (!dev && !n) hint = 'Select a device and add files to get started.';
    else if (!dev) hint = 'Select a device to send to.';
    else if (!n) hint = 'Add at least one file to send.';
    else if (dev.demo) hint = 'Demo device: this transfer will only be simulated.';
    el.hint.textContent = hint;
  }

  function updateOverall() {
    const q = state.queue; if (!q.length) return;
    const total = q.reduce((s, f) => s + f.size, 0);
    const done = q.reduce((s, f) => s + f.size * (f.progress / 100), 0);
    const pct = Math.round((done / total) * 100);
    const finished = q.filter((f) => f.status !== 'ready' && f.status !== 'sending').length;
    const current = Math.min(finished + 1, q.length);
    const verb = state.device.demo ? 'Simulating transfer to' : 'Sending to';
    el.overallLabel.textContent = `${verb} ${state.device.name} · file ${current} of ${q.length}`;
    el.overallPct.textContent = `${pct}%`;
    el.overallTrack.style.setProperty('--p', pct / 100);
    el.overallTrack.setAttribute('aria-valuenow', pct);
  }

  async function start() {
    const dev = LL.devices.getSelected();
    if (!dev || !state.files.length || !navigator.onLine) return;

    const queue = state.files.slice();
    queue.forEach((f) => { f.status = 'ready'; f.progress = 0; f.error = null; f.simulated = LL.transport.isSimulated(dev); updateRow(f); });
    Object.assign(state, { sending: true, ctrl: new AbortController(), queue, device: dev });
    LL.devices.setLocked(true);
    el.overall.hidden = false;
    syncSend(); updateOverall();

    let ok = 0; let failed = 0; let canceled = false;
    for (const f of queue) {
      if (state.ctrl.signal.aborted) break;
      f.status = 'sending'; f.progress = 0; updateRow(f); updateOverall();
      try {
        await LL.transport.send(f.file, dev, {
          signal: state.ctrl.signal,
          onProgress: (p) => { f.progress = p; updateRow(f); updateOverall(); },
        });
        f.progress = 100; f.status = f.simulated ? 'simulated' : 'done'; ok++;
      } catch (err) {
        if (err.name === 'AbortError') { f.status = 'canceled'; canceled = true; }
        else { f.status = 'error'; f.error = err.message || 'Unknown error'; failed++; }
      }
      updateRow(f); updateOverall();
    }

    Object.assign(state, { sending: false, ctrl: null, queue: [], device: null });
    el.overall.hidden = true;
    LL.devices.setLocked(false);

    if (canceled) LL.ui.toast({ type: 'info', message: 'Transfer canceled.' });
    else if (failed) LL.ui.toast({ type: 'error', message: `${plural(failed, 'file', 'files')} failed to send.` });
    else if (dev.demo) LL.ui.toast({ type: 'info', message: 'Simulation finished. No file was actually sent.', duration: 6000 });
    else LL.ui.toast({ type: 'success', message: `${plural(ok, 'file', 'files')} sent to ${dev.name}.` });

    if (!canceled && !failed && LL.settings.get('clearAfterSend')) clearAll(); else syncSend();
  }

  function cancel() { if (state.ctrl) state.ctrl.abort(); }

  LL.transfers = { init, isSending: () => state.sending };
})(window.LocalLink);
