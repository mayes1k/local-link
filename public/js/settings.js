/* Local-Link — user settings (persisted in localStorage), profile name editing, settings panel. */
(function (LL) {
  'use strict';
  const { $, $$, bus } = LL.util;

  const KEY = 'locallink.settings.v2';
  const THEMES = ['light', 'dark', 'system'];
  const ANIMALS = ['Otter', 'Fox', 'Heron', 'Lynx', 'Panda', 'Falcon', 'Koala', 'Badger', 'Gecko', 'Lark'];
  const NAME_MAX = 24;

  const randomName = () => `Anonymous ${ANIMALS[Math.floor(Math.random() * ANIMALS.length)]}`;
  const defaults = () => ({ name: randomName(), theme: 'system', demoDevices: false, reduceMotion: false, clearAfterSend: false });

  /** Trim, collapse spaces, validate. Returns { ok, value, error }. */
  function validateName(raw) {
    const value = String(raw).replace(/\s+/g, ' ').trim();
    if (!value) return { ok: false, error: 'Please enter a name.' };
    if (value.length > NAME_MAX) return { ok: false, error: `Name must be ${NAME_MAX} characters or fewer.` };
    if (/[\u0000-\u001f\u007f<>]/.test(value)) return { ok: false, error: 'Name contains characters that are not allowed.' };
    return { ok: true, value };
  }

  let state = load();

  function load() {
    const base = defaults();
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (raw && typeof raw === 'object') {
        if (typeof raw.name === 'string' && validateName(raw.name).ok) base.name = validateName(raw.name).value;
        if (THEMES.includes(raw.theme)) base.theme = raw.theme;
        ['demoDevices', 'reduceMotion', 'clearAfterSend'].forEach((k) => { if (typeof raw[k] === 'boolean') base[k] = raw[k]; });
      }
    } catch (e) { /* storage unavailable or corrupted: fall back to defaults */ }
    return base;
  }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { LL.ui && LL.ui.toast({ type: 'warning', message: 'Settings could not be saved in this browser.' }); }
  }

  const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
  function applyAppearance() {
    const root = document.documentElement;
    const dark = state.theme === 'dark' || (state.theme === 'system' && mqDark.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    if (state.reduceMotion) root.dataset.motion = 'reduced'; else delete root.dataset.motion;
  }

  const get = (key) => (key ? state[key] : { ...state });

  function set(patch) {
    const changed = Object.keys(patch).filter((k) => state[k] !== patch[k]);
    if (!changed.length) return;
    state = { ...state, ...patch };
    persist();
    applyAppearance();
    bus.emit('settings:changed', { changed, state: get() });
  }

  function reset() {
    const prev = state;
    state = defaults();
    persist();
    applyAppearance();
    bus.emit('settings:changed', { changed: Object.keys(state).filter((k) => prev[k] !== state[k]), state: get() });
  }

  /* ---------- Profile (inline name editing) ---------- */
  const profile = {};

  function initProfile() {
    profile.view = $('#profile-view'); profile.name = $('#profile-name');
    profile.form = $('#name-form'); profile.input = $('#name-input'); profile.error = $('#name-error');
    profile.edit = $('#btn-edit-name');

    const open = () => {
      profile.view.hidden = true; profile.form.hidden = false;
      profile.input.value = state.name; clearError(profile.input, profile.error);
      profile.input.focus(); profile.input.select();
    };
    const close = (refocus = true) => {
      profile.form.hidden = true; profile.view.hidden = false; clearError(profile.input, profile.error);
      if (refocus) profile.edit.focus();
    };

    profile.edit.addEventListener('click', open);
    $('#name-cancel').addEventListener('click', () => close());
    profile.input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    profile.input.addEventListener('input', () => clearError(profile.input, profile.error));
    profile.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = validateName(profile.input.value);
      if (!r.ok) return showError(profile.input, profile.error, r.error);
      if (r.value !== state.name) {
        set({ name: r.value });
        LL.ui.toast({ type: 'success', message: `You now appear as “${r.value}”.` });
      }
      close();
    });
  }

  function showError(input, out, msg) {
    out.textContent = msg; out.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.classList.remove('is-shaking'); void input.offsetWidth; input.classList.add('is-shaking');
    input.focus();
  }
  function clearError(input, out) { out.hidden = true; out.textContent = ''; input.removeAttribute('aria-invalid'); }

  /* ---------- Settings panel ---------- */
  function initPanel() {
    const dlg = $('#settings-dialog');
    const nameForm = $('#set-name-form'); const nameInput = $('#set-name'); const nameError = $('#set-name-error');
    const themeBtns = $$('[data-theme-choice]'); const switches = $$('[data-pref]');
    const resetBtn = $('#btn-reset');

    const sync = () => {
      if (document.activeElement !== nameInput) nameInput.value = state.name;
      themeBtns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeChoice === state.theme)));
      switches.forEach((s) => { s.checked = !!state[s.dataset.pref]; });
      $('#profile-name').textContent = state.name;
    };

    $('#btn-settings').addEventListener('click', (e) => { sync(); clearError(nameInput, nameError); LL.ui.openOverlay(dlg, e.currentTarget); });

    nameForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const r = validateName(nameInput.value);
      if (!r.ok) return showError(nameInput, nameError, r.error);
      clearError(nameInput, nameError);
      if (r.value === state.name) return LL.ui.toast({ type: 'info', message: 'Name unchanged.' });
      set({ name: r.value });
      LL.ui.toast({ type: 'success', message: 'Name saved.' });
    });
    nameInput.addEventListener('input', () => clearError(nameInput, nameError));

    themeBtns.forEach((b) => b.addEventListener('click', () => set({ theme: b.dataset.themeChoice })));
    switches.forEach((s) => s.addEventListener('change', () => set({ [s.dataset.pref]: s.checked })));

    let armed = false; let armTimer;
    resetBtn.addEventListener('click', () => {
      if (!armed) {
        armed = true; resetBtn.textContent = 'Click again to confirm';
        armTimer = setTimeout(disarm, 4000); return;
      }
      disarm(); reset(); sync();
      LL.ui.toast({ type: 'info', message: 'Settings were reset to defaults.' });
    });
    function disarm() { armed = false; clearTimeout(armTimer); resetBtn.textContent = 'Reset all settings'; }
    dlg.addEventListener('close', disarm);

    const setMode = () => { $('#info-mode').textContent = LL.transport.modeLabel(); };
    setMode(); bus.on('transport:status', setMode);
    bus.on('settings:changed', sync);
    sync();
  }

  function init() {
    applyAppearance();
    mqDark.addEventListener('change', () => { if (state.theme === 'system') applyAppearance(); });
    initProfile();
    initPanel();
    persist(); // keeps the generated anonymous name stable across visits
  }

  LL.settings = { init, get, set, reset, validateName };
})(window.LocalLink);
