// App shell: tabs, whole-window drag and drop, offline support.
import { $, $$, onResults } from './util.js';
import * as images from './images.js';
import * as editor from './editor.js';
import * as pdf from './pdftools.js';
import * as video from './video.js';
import * as hist from './history.js';

const tools = { images, edit: editor, pdf, video, history: hist };
const LABELS = { images: 'Convert', edit: 'Edit', pdf: 'PDF', video: 'Video' };
const started = new Set();
let current = 'images';

function show(name) {
  if (!tools[name]) name = 'images';
  current = name;
  for (const key of Object.keys(tools)) $(`#tool-${key}`).hidden = key !== name;
  $$('.tabs a').forEach(a => a.dataset.tab === name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (!started.has(name)) { started.add(name); tools[name].init($(`#tool-${name}`), { go }); }
  else tools[name].shown?.();
}
function go(name, payload) {
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  show(name);
  if (payload) tools[name].receive?.(payload);
}
addEventListener('hashchange', () => show(location.hash.slice(1)));
show(location.hash.slice(1) || 'images');

// Every finished file is also kept in History, on this device.
onResults.fn = outs => hist.keep(outs, LABELS[current] || '');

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
