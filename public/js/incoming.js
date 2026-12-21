/* Local-Link — incoming files: accept / decline, receive progress, save to disk. */
(function (LL) {
  'use strict';
  const { $, bus, esc, icon, formatBytes } = LL.util;

  const MAX_INCOMING = 1024 * 1024 * 1024; // received files are held in memory until saved
  let section; let list;

  function init() {
    section = $('#incoming'); list = $('#incoming-list');
    bus.on('incoming:offer', add);
    list.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]'); if (!btn) return;
      const li = btn.closest('.incoming-item'); li._act(btn.dataset.act);
    });
  }

  function add(offer) {
    if (offer.size > MAX_INCOMING) {
      offer.decline();
      return LL.ui.toast({ type: 'warning', message: `Declined “${offer.name}” from ${offer.from.name}: files over 1 GB are not supported yet.` });
    }
    const li = document.createElement('li');
    li.className = 'file-item incoming-item'; li.dataset.id = offer.id;
    li.innerHTML = `
      <span class="file-icon" data-kind="other">${icon('download')}</span>
      <div class="file-info">
        <p class="incoming-from"></p>
        <p class="file-name" title="${esc(offer.name)}">${esc(offer.name)}</p>
        <p class="file-meta">${formatBytes(offer.size)} · <span class="file-status"></span></p>
        <div class="file-progress" hidden>
          <div class="progress" role="progressbar" aria-label="Receiving ${esc(offer.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="progress-bar"></span></div>
          <span class="file-pct">0%</span>
        </div>
      </div>
      <div class="incoming-actions"></div>`;
    $('.incoming-from', li).textContent = `${offer.from.name} wants to send you a file`;
    const q = (s) => $(s, li);
    let url = null; let blob = null;

    const setState = (state, text, actions) => {
      li.dataset.status = state;
      q('.file-status').textContent = text;
      q('.file-progress').hidden = state !== 'sending';
      q('.incoming-actions').innerHTML = actions;
    };
    const dismiss = () => {
      if (url) URL.revokeObjectURL(url);
      li.classList.add('is-leaving');
      setTimeout(() => { li.remove(); if (!list.children.length) section.hidden = true; }, LL.ui.wait(200));
    };
    const X = `<button type="button" class="icon-btn icon-btn--sm" data-act="dismiss" aria-label="Dismiss">${icon('x')}</button>`;

    li._act = (act) => {
      if (act === 'accept') { setState('sending', 'Receiving…', `<button type="button" class="btn btn-ghost btn-sm" data-act="cancel">Cancel</button>`); offer.accept(); }
      else if (act === 'decline') { offer.decline(); dismiss(); }
      else if (act === 'cancel') { offer.cancel(); setState('canceled', 'Canceled', X); }
      else if (act === 'dismiss') dismiss();
      else if (act === 'save' && blob) {
        url = url || URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = offer.name; document.body.appendChild(a); a.click(); a.remove();
        LL.ui.toast({ type: 'success', message: `“${offer.name}” saved to your downloads.` });
      }
    };

    offer.hooks.progress = (pct) => {
      q('.progress-bar').parentElement.style.setProperty('--p', pct / 100);
      q('.progress').setAttribute('aria-valuenow', pct);
      q('.file-pct').textContent = `${pct}%`;
    };
    offer.hooks.complete = (b) => {
      blob = b;
      setState('done', 'Received', `<button type="button" class="btn btn-primary btn-sm" data-act="save">${icon('download')}Save</button>${X}`);
      LL.ui.toast({ type: 'success', message: `Received “${offer.name}” from ${offer.from.name}.` });
    };
    offer.hooks.canceled = () => setState('canceled', `Canceled by ${offer.from.name}`, X);
    offer.hooks.error = (err) => setState('error', err.message, X);

    setState('pending', 'Waiting for your answer',
      `<button type="button" class="btn btn-ghost btn-sm" data-act="decline">Decline</button><button type="button" class="btn btn-primary btn-sm" data-act="accept">Accept</button>`);
    section.hidden = false;
    list.prepend(li);
    li.scrollIntoView({ block: 'nearest', behavior: LL.ui.prefersReducedMotion() ? 'auto' : 'smooth' });
    LL.ui.toast({ type: 'info', message: `${offer.from.name} wants to send you “${offer.name}”.`, duration: 6000 });
  }

  LL.incoming = { init };
})(window.LocalLink);
