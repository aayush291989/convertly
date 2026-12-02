// App shell: tabs, whole-window drag and drop, offline support.
import { $, $$ } from './util.js';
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
