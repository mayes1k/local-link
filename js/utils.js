/* Local-Link — shared helpers and a tiny event bus.
 * Scripts are plain (non-module) files sharing the `LocalLink` namespace,
 * so the prototype also works when index.html is opened straight from disk. */
(function (LL) {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* Event bus: bus.on('files:changed', fn) / bus.emit('files:changed', data).
   * Events: settings:changed, devices:changed, device:selected, files:changed, connection:changed */
  const listeners = new Map();
  const bus = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    emit(event, data) {
      (listeners.get(event) || []).forEach((fn) => {
        try { fn(data); } catch (err) { console.error(`[bus:${event}]`, err); }
      });
    },
  };

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

  const icon = (name, cls = '') =>
    `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;

  function formatBytes(n) {
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n < 1024) return `${n} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let i = -1;
    do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
    return `${n.toFixed(2)} ${units[i]}`;
  }

  const EXT_KINDS = {
    doc: ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'ppt', 'pptx', 'odp', 'xls', 'xlsx', 'ods', 'csv', 'json', 'xml', 'html'],
    image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'heic', 'bmp', 'ico', 'tiff'],
    audio: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus'],
    video: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'],
    archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'],
  };

  /** Returns { kind, label } for a File: kind drives the icon colour, label is the short type (e.g. "PDF"). */
  function fileInfo(file) {
    const m = /\.([^.\s]+)$/.exec(file.name);
    const ext = m ? m[1].toLowerCase() : '';
    let kind = 'other';
    const mime = file.type || '';
    if (mime.startsWith('image/')) kind = 'image';
    else if (mime.startsWith('audio/')) kind = 'audio';
    else if (mime.startsWith('video/')) kind = 'video';
    else {
      for (const k in EXT_KINDS) if (EXT_KINDS[k].includes(ext)) { kind = k; break; }
    }
    const label = ext ? ext.toUpperCase().slice(0, 5) : (mime.split('/')[1] || 'File').toUpperCase().slice(0, 5);
    return { kind, label };
  }

  const uid = () =>
    (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);

  /** 16 hex chars: ids of devices and transfers (fixed length so it can prefix binary frames). */
  const rid = () => {
    const b = new Uint8Array(8);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(b); else for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  };

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  LL.util = { $, $$, bus, esc, icon, formatBytes, fileInfo, uid, rid, plural };
})(window.LocalLink = window.LocalLink || {});
