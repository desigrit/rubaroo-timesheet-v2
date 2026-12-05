'use strict';

// This runs in the document head, before the signed-in user's first paint.
const appearance_ = (() => {
  const modes = ['system', 'light', 'dark'];
  const palettes = {
    rubaroo: 'Rubaroo',
    gulmohar: 'Gulmohar',
    jamun: 'Jamun',
    pride: 'Pride',
    monsoon: 'Monsoon',
    marigold: 'Marigold'
  };
  const defaults = { mode: 'system', palette: 'rubaroo' };
  const media = matchMedia('(prefers-color-scheme: dark)');
  let owner,
    key,
    preference,
    persistent = true;
  function apply() {
    const root = document.documentElement;
    root.dataset.palette = preference.palette;
    root.dataset.tone =
      preference.mode === 'system' ? (media.matches ? 'dark' : 'light') : preference.mode;
    for (const radio of document.querySelectorAll('input[data-appearance]'))
      radio.checked = preference[radio.dataset.appearance] === radio.value;
    const paletteName = document.getElementById('palette-name');
    if (paletteName) paletteName.textContent = palettes[preference.palette];
    const note = document.getElementById('appearance-note');
    if (note)
      note.textContent = persistent
        ? 'Saved for your account in this browser.'
        : 'Applies for this visit. Browser storage is unavailable.';
  }
  function read() {
    let stored;
    if (key)
      try {
        stored = JSON.parse(localStorage.getItem(key) || 'null');
        persistent = true;
      } catch {
        persistent = false;
      }
    preference = {
      mode: modes.includes(stored?.mode) ? stored.mode : defaults.mode,
      palette: Object.hasOwn(palettes, stored?.palette) ? stored.palette : defaults.palette
    };
    apply();
  }
  function connect(email) {
    if (owner === email) return;
    owner = email;
    key = email ? 'rubaroo.appearance.v1.' + encodeURIComponent(email) : '';
    read();
  }
  function set(field, value) {
    if (
      !key ||
      !(
        (field === 'mode' && modes.includes(value)) ||
        (field === 'palette' && Object.hasOwn(palettes, value))
      )
    )
      return;
    preference = { ...preference, [field]: value };
    try {
      localStorage.setItem(key, JSON.stringify(preference));
      persistent = true;
    } catch {
      persistent = false;
    }
    apply();
  }
  const encoded = document.documentElement.dataset.viewer || '';
  connect(encoded && !encoded.startsWith('__') ? decodeURIComponent(encoded) : '');
  media.addEventListener('change', apply);
  window.addEventListener('storage', (e) => {
    if (key && (!e.key || e.key === key)) read();
  });
  return { modes, palettes, connect, set, apply };
})();
