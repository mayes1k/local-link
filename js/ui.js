/* Local-Link — generic UI helpers: toasts, overlays (panel / modal), connection status. */
(function (LL) {
  'use strict';
  const { $, $$, bus, icon } = LL.util;

  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const prefersReducedMotion = () => mqReduce.matches || document.documentElement.dataset.motion === 'reduced';
  /** Delay to wait for a CSS animation to end (0 when motion is reduced). */
  const wait = (ms) => (prefersReducedMotion() ? 0 : ms);

  /* ---------- Toasts ---------- */
  const TOAST_ICON = { info: 'info', success: 'check', warning: 'alert', error: 'alert' };

  function dismissToast(t) {
    if (!t || t.classList.contains('is-leaving')) return;
    clearTimeout(t._timer);
    t.classList.add('is-leaving');
    setTimeout(() => t.remove(), wait(180));
  }

  function toast({ type = 'info', message, duration = 4200 }) {
    const host = $('#toasts');
    while (host.children.length >= 3) { const old = host.firstElementChild; clearTimeout(old._timer); old.remove(); }
    const t = document.createElement('div');
    t.className = `toast toast--${type}`;
    t.setAttribute('role', type === 'error' ? 'alert' : 'status');
    t.innerHTML = `<span class="toast-icon">${icon(TOAST_ICON[type] || 'info')}</span>
      <p class="toast-msg"></p>
      <button type="button" class="icon-btn icon-btn--sm toast-close" aria-label="Dismiss">${icon('x')}</button>`;
    $('.toast-msg', t).textContent = message;
    $('.toast-close', t).addEventListener('click', () => dismissToast(t));
    host.appendChild(t);
    t._timer = setTimeout(() => dismissToast(t), duration);
    return t;
  }

  /* ---------- Overlays: <dialog class="overlay"> with animated open / close ---------- */
  const openers = new WeakMap();

  function openOverlay(dlg, opener) {
    if (dlg.open) return;
    openers.set(dlg, opener || document.activeElement);
    dlg.showModal();
    document.documentElement.classList.add('scroll-lock');
    requestAnimationFrame(() => requestAnimationFrame(() => dlg.classList.add('is-open')));
    bus.emit('overlay:opened', dlg.id);
  }

  function closeOverlay(dlg) {
    if (!dlg.open || dlg.dataset.closing) return;
    dlg.dataset.closing = '1';
    dlg.classList.remove('is-open');
    setTimeout(() => {
      dlg.close();
      delete dlg.dataset.closing;
      if (!$('dialog[open]')) document.documentElement.classList.remove('scroll-lock');
      const opener = openers.get(dlg);
      if (opener && opener.focus && document.contains(opener)) opener.focus();
    }, wait(220));
  }

  function initOverlays() {
    $$('dialog.overlay').forEach((dlg) => {
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeOverlay(dlg); }); // Esc key
      dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeOverlay(dlg); });
    });
    $('#btn-about').addEventListener('click', (e) => openOverlay($('#about-dialog'), e.currentTarget));
  }

  /* ---------- Connection indicator ---------- */
  // navigator.onLine only says whether the device has a network interface up, which is what
  // this prototype needs. Real reachability of peers will come with device discovery.
  function initConnection() {
    const pill = $('#connection-status');
    const text = $('.status-text', pill);
    const apply = (announce) => {
      const online = navigator.onLine;
      pill.dataset.state = online ? 'online' : 'offline';
      text.textContent = online ? 'Online' : 'Offline';
      if (announce) {
        toast(online ? { type: 'success', message: 'Back online.' } : { type: 'warning', message: 'You are offline. Sending is paused until you reconnect.' });
      }
      bus.emit('connection:changed', online);
    };
    window.addEventListener('online', () => apply(true));
    window.addEventListener('offline', () => apply(true));
    apply(false);
  }

  function init() {
    initOverlays();
    initConnection();
  }

  LL.ui = { init, toast, openOverlay, closeOverlay, prefersReducedMotion, wait };
})(window.LocalLink);
