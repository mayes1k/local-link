/* Local-Link — "Available Devices": discovery state, grid rendering, selection. */
(function (LL) {
  'use strict';
  const { $, bus, esc, icon } = LL.util;

  const state = { list: [], selectedId: null, scanning: false, error: false, locked: false, pending: false };
  let body; let scanBtn; let ctrl = null; let token = 0;

  function init() {
    body = $('#devices-body'); scanBtn = $('#btn-scan');
    scanBtn.addEventListener('click', scan);
    body.addEventListener('click', (e) => {
      const rescan = e.target.closest('[data-action="scan"]');
      if (rescan) return scan();
      const btn = e.target.closest('.device');
      if (btn && !btn.disabled) select(btn.dataset.id === state.selectedId ? null : btn.dataset.id);
    });
    bus.on('settings:changed', ({ changed }) => { if (changed.includes('demoDevices')) scan(); });
    LL.transport.onDevices(applyLive);
    scan();
  }

  async function scan() {
    if (state.locked) { state.pending = true; return; }
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    const mine = ++token;
    state.scanning = true; state.error = false; render();
    try {
      const list = await LL.transport.discover({ signal: ctrl.signal });
      if (mine !== token) return;
      state.list = list;
      if (!list.some((d) => d.id === state.selectedId)) select(null);
      bus.emit('devices:changed', list);
    } catch (err) {
      if (err.name === 'AbortError' || mine !== token) return;
      state.list = []; state.error = true;
      select(null);
      LL.ui.toast({ type: 'error', message: 'Could not scan for devices. Please try again.' });
    }
    state.scanning = false; render();
  }

  function select(id) {
    if (state.selectedId === id) return;
    state.selectedId = id;
    updateSelection();
    bus.emit('device:selected', getSelected());
  }

  function updateSelection() {
    body.querySelectorAll('.device').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === state.selectedId)));
  }

  function setLocked(locked) {
    state.locked = locked;
    body.classList.toggle('is-locked', locked);
    scanBtn.disabled = locked;
    if (!locked && state.pending) { state.pending = false; scan(); }
  }

  const keyOf = (l) => l.map((d) => `${d.id}|${d.name}|${d.status}`).join(',');
  /** Live device changes pushed by the transport (a window opened or closed). */
  function applyLive(list) {
    if (state.scanning) return;
    if (state.locked) { state.pending = true; return; }
    if (keyOf(list) === keyOf(state.list)) return;
    state.list = list; state.error = false;
    if (state.selectedId && !list.some((d) => d.id === state.selectedId)) select(null);
    render();
  }

  const getSelected = () => state.list.find((d) => d.id === state.selectedId) || null;

  function render() {
    scanBtn.disabled = state.scanning || state.locked;
    scanBtn.classList.toggle('is-spinning', state.scanning);
    body.setAttribute('aria-busy', String(state.scanning));

    if (state.scanning) {
      body.innerHTML = `<div class="devices-grid" role="status" aria-label="Looking for devices">${
        [0, 1, 2].map((i) => `<div class="device-skeleton" style="--i:${i}"><span class="skeleton skeleton-avatar"></span><span class="skeleton skeleton-line"></span></div>`).join('')
      }</div>`;
      return;
    }
    if (state.error || !state.list.length) {
      const title = state.error ? 'Scan failed' : 'No devices available';
      const text = state.error
        ? 'Something went wrong while looking for devices.'
        : 'Open Local-Link in another browser window or tab and it will show up here.';
      body.innerHTML = `<div class="empty">
        <span class="empty-icon">${icon(state.error ? 'alert' : 'wifi')}</span>
        <p class="empty-title">${title}</p><p class="empty-text">${text}</p>
        <button type="button" class="btn btn-outline" data-action="scan">${icon('refresh')}Scan again</button></div>`;
      return;
    }
    body.innerHTML = `<div class="devices-grid" role="group" aria-label="Devices">${state.list.map((d, i) => {
      const busy = d.status === 'busy';
      return `<button type="button" class="device" data-id="${esc(d.id)}"${d.demo ? ' data-demo' : ''} style="--i:${i}" aria-pressed="${d.id === state.selectedId}"${busy ? ' disabled' : ''}>
        <span class="device-avatar">
          <span class="avatar" aria-hidden="true">${icon('user', 'icon-fill')}</span>
          <span class="device-badge" aria-hidden="true">${icon('wifi')}</span>
          <span class="device-check" aria-hidden="true">${icon('check')}</span>
        </span>
        <span class="device-name">${esc(d.name)}</span>
        <span class="device-status"><span class="dot dot-live" aria-hidden="true"></span>${d.demo ? 'Demo' : busy ? 'Busy' : 'Available'}</span>
      </button>`;
    }).join('')}</div>`;
  }

  LL.devices = { init, scan, getSelected, setLocked };
})(window.LocalLink);
