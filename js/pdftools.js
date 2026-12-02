// Merge PDFs, and turn PDF pages into pictures. "Pictures to PDF" lives in the Convert tab.
import { $, $$, esc, pdfLib, pdfjs, hookPicker, hookDrop, isPdf, fileRow, listActions, showResults, ui, fmtBytes, baseName,
  plural, cleanName, makeCanvas, toBlob, freeCanvas, MAX_AREA, nextFrame } from './util.js';

let root, U, mode = 'merge', busy = false, app;
const docs = [];

const TEXT = {
  merge: ['Merge PDFs', 'Join several PDFs into one, in the order you choose.', 'Choose PDFs'],
  extract: ['PDF to pictures', 'Save every page of a PDF as a JPEG or PNG picture.', 'Choose a PDF'],
};

export function init(el, ctx) {
  root = el; app = ctx;
  U = ui($('.panel', root));
  hookPicker(root, isPdf, add);
  hookDrop($('#pdf-drop'), isPdf, add);
  hookDrop($('.list-wrap', root), isPdf, add);
  $('[data-add]', root).onclick = () => $('input[type=file]', root).click();
  $('[data-clear]', root).onclick = () => { docs.length = 0; U.clear(); render(); };
  listActions($('#pdf-list'), docs, render);
  $('#pdf-mode').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.v === 'pics') { app.go('images', { pdf: true }); return; }
    setMode(b.dataset.v);
  };
  $('#pdf-go').onclick = run;
  setMode('merge');
}

export function receive(files) { const f = files.filter(isPdf); if (f.length) add(f); }

function setMode(m) {
  mode = m;
  $$('#pdf-mode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === m));
  const [t, sub, pick] = TEXT[m];
  $('#pdf-title').textContent = t; $('#pdf-sub').textContent = sub; $('[data-pick]', root).textContent = pick;
  $('input[type=file]', root).multiple = m === 'merge';
  $('#pdf-merge-opts').hidden = m !== 'merge';
  $('#pdf-extract-opts').hidden = m !== 'extract';
  U.clear();
  render();
}

async function add(files) {
  U.clear();
  if (mode === 'extract') docs.length = 0;
  for (const file of mode === 'extract' ? files.slice(0, 1) : files) {
    if (docs.some(d => d.file.name === file.name && d.file.size === file.size)) continue;
    const d = { file, pages: null, note: '' };
    docs.push(d);
    countPages(d);
  }
  render();
}

async function countPages(d) {
  try {
    const { PDFDocument } = await pdfLib();
    const doc = await PDFDocument.load(await d.file.arrayBuffer(), { ignoreEncryption: true });
    d.pages = doc.getPageCount();
    if (doc.isEncrypted) d.note = 'password-protected';
  } catch { d.note = 'can’t be read'; }
  render();
}

function render() {
  const has = docs.length > 0;
  $('#pdf-drop').hidden = has;
  $('.list-wrap', root).hidden = !has;
  $('[data-add]', root).hidden = mode === 'extract';
  $('.count', root).textContent = mode === 'extract' ? 'PDF' : plural(docs.length, 'PDF');
  $('#pdf-list').innerHTML = docs.map((d, i) => fileRow(i, docs.length, null, d.file.name,
    [d.pages == null ? 'counting pages…' : plural(d.pages, 'page'), fmtBytes(d.file.size)].join(' · '),
    d.note ? ` · <span class="st bad">${esc(d.note)}</span>` : '')).join('');
  const go = $('#pdf-go');
  const total = docs.reduce((s, d) => s + (d.pages || 0), 0);
  if (mode === 'merge') {
    go.disabled = busy || docs.length < 2;
    go.textContent = busy ? 'Merging…' : docs.length < 2 ? 'Add at least 2 PDFs' : `Merge ${plural(docs.length, 'PDF')} · ${plural(total, 'page')}`;
  } else {
    go.disabled = busy || !docs.length;
    go.textContent = busy ? 'Working…' : docs.length ? `Save ${plural(total, 'page')} as pictures` : 'Save pages as pictures';
  }
}

async function run() {
  if (busy) return;
  busy = true; U.clear(); U.progress(0); render();
  try {
    if (mode === 'merge') await merge(); else await extract();
  } catch (e) {
    U.say(/encrypt|password/i.test(e.message) ? 'One of the PDFs is password-protected. Remove the password first.' : e.message, true);
  } finally { busy = false; U.progress(null); render(); }
}

async function merge() {
  const { PDFDocument } = await pdfLib();
  const out = await PDFDocument.create();
  out.setCreator('Convertly'); out.setProducer('Convertly');
  for (let i = 0; i < docs.length; i++) {
    const src = await PDFDocument.load(await docs[i].file.arrayBuffer());
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
    U.progress((i + 1) / docs.length);
    await nextFrame();
  }
  const blob = new Blob([await out.save()], { type: 'application/pdf' });
  const name = `${cleanName($('#pdf-name').value, 'Combined')}.pdf`;
  U.say(`Made ${name} · ${plural(out.getPageCount(), 'page')} · ${fmtBytes(blob.size)}`);
  showResults(U.results, [{ blob, name }], 'Your PDF');
}

async function extract() {
  const lib = await pdfjs();
  const d = docs[0];
  const pdf = await lib.getDocument({ data: new Uint8Array(await d.file.arrayBuffer()) }).promise;
  const type = $('#pdf-fmt').value, ext = type === 'image/png' ? 'png' : 'jpg', scale = +$('#pdf-scale').value;
  const digits = Math.max(2, String(pdf.numPages).length), outs = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    let vp = page.getViewport({ scale });
    if (vp.width * vp.height > MAX_AREA) vp = page.getViewport({ scale: scale * Math.sqrt(MAX_AREA / (vp.width * vp.height)) });
    const c = makeCanvas(Math.floor(vp.width), Math.floor(vp.height)), ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await toBlob(c, type, 0.9);
    freeCanvas(c);
    outs.push({ blob, name: `${baseName(d.file.name)}-${String(n).padStart(digits, '0')}.${ext}`, thumb: URL.createObjectURL(blob) });
    U.progress(n / pdf.numPages);
    page.cleanup();
  }
  pdf.destroy();
  U.say(`Saved ${plural(outs.length, 'page')} as ${ext.toUpperCase()} pictures · ${fmtBytes(outs.reduce((s, o) => s + o.blob.size, 0))}`);
  showResults(U.results, outs, 'Your pictures', `${baseName(d.file.name)} pages`);
}
