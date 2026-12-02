// App shell: tabs, whole-window drag and drop, offline support.
import { $, $$, esc } from './util.js';
import { CHANGES, LATEST } from './changes.js';
import * as images from './images.js';
import * as editor from './editor.js';
import * as pdf from './pdftools.js';
import * as video from './video.js';

const tools = { images, edit: editor, pdf, video };
const started = new Set();
let current = 'images';

function show(name) {
  if (!tools[name]) name = 'images';
  current = name;
  for (const key of Object.keys(tools)) $(`#tool-${key}`).hidden = key !== name;
  $$('.tabs a').forEach(a => a.dataset.tab === name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (!started.has(name)) { started.add(name); tools[name].init($(`#tool-${name}`), { go }); }
}
function go(name, payload) {
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  show(name);
  if (payload) tools[name].receive?.(payload);
}
addEventListener('hashchange', () => show(location.hash.slice(1)));
show(location.hash.slice(1) || 'images');

// Files dropped anywhere on the window go to the open tool.
const cover = $('#dropcover');
let depth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; cover.hidden = false; } });
addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; cover.hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); depth = 0; cover.hidden = true;
  tools[current].receive?.([...e.dataTransfer.files]);
});

// Works offline once visited (needs https or localhost).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// "Install app": Chrome's own prompt when it offers one, otherwise steps for this device.
const installBtn = $('#install');
if (installBtn) {
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const ua = navigator.userAgent;
const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let deferred = null;
if (!standalone) installBtn.hidden = false;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; installBtn.hidden = false; });
addEventListener('appinstalled', () => { installBtn.hidden = true; deferred = null; });
installBtn.onclick = async () => {
  if (deferred) { deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; return; }
  const share = '<b>Share</b> <svg viewBox="0 0 24 24" width="16" height="16" style="vertical-align:-3px"><path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg>';
  let steps;
  if (ios && /CriOS/.test(ua)) steps = [`Tap ${share} in the address bar (top right).`, 'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>.'];
  else if (ios && !/Safari/.test(ua) || ios && /FxiOS|EdgiOS/.test(ua)) steps = ['Open this page in <b>Safari</b> or <b>Chrome</b>.', `Tap ${share}.`, 'Tap <b>Add to Home Screen</b>.'];
  else if (ios) steps = [`Tap ${share} at the bottom of the screen (or top right on iPad).`, 'Scroll down and tap <b>Add to Home Screen</b>.', 'Tap <b>Add</b>.'];
  else if (/Android/.test(ua)) steps = ['Tap <b>⋮</b> at the top right of Chrome.', 'Tap <b>Add to Home screen</b> (or <b>Install app</b>).', 'Tap <b>Install</b> or <b>Add</b>.'];
  else if (/Edg\//.test(ua)) steps = ['Click <b>…</b> at the top right of Edge.', 'Choose <b>Apps</b> → <b>Install this site as an app</b>.'];
  else if (/Chrome\//.test(ua)) steps = ['Click the install icon at the right end of the address bar, if you see it.', 'Or click <b>⋮</b> → <b>Cast, save and share</b> → <b>Install page as app…</b>', 'Click <b>Install</b>.'];
  else if (/Safari/.test(ua)) steps = ['In Safari, choose <b>File</b> → <b>Add to Dock…</b>', 'Click <b>Add</b>.'];
  else steps = ['Open this page in <b>Chrome</b>, <b>Edge</b> or <b>Safari</b> to install it.', 'You can also just bookmark it: everything works in the browser too.'];
  $('#ih-steps').innerHTML = steps.map(s => `<li>${s}</li>`).join('');
  $('#install-help').showModal();
};
}

// What's new: the history of changes, with a dot until the latest one has been seen.
const SEEN = 'convertly-seen-version';
const store = { get() { try { return localStorage.getItem(SEEN); } catch { return null; } }, set(v) { try { localStorage.setItem(SEEN, v); } catch {} } };
const newer = (a, b) => { const x = a.split('.').map(Number), y = (b || '0').split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
let seen = store.get();
if (seen == null) {
  // People who used Convertly before this list existed have seen up to 1.4; brand-new visitors have nothing "new" yet.
  seen = navigator.serviceWorker?.controller ? '1.4' : LATEST;
  store.set(seen);
}
const newsBtn = $('#news');
if (newsBtn) {
  $('.dot', newsBtn).hidden = !newer(LATEST, seen);
  newsBtn.onclick = () => {
    const fmt = d => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
    $('#news-list').innerHTML = CHANGES.map(c => `<section>
      <h3><span class="ver">v${esc(c.version)}</span>${esc(c.title)}${newer(c.version, seen) ? '<span class="new">New</span>' : ''}<time datetime="${c.date}">${fmt(c.date)}</time></h3>
      <ul>${c.items.map(i => `<li>${i}</li>`).join('')}</ul></section>`).join('');
    $('#news-sheet').showModal();
    $('#news-list').scrollTop = 0;
    document.activeElement?.blur();
    store.set(LATEST); seen = LATEST;
    $('.dot', newsBtn).hidden = true;
  };
}
