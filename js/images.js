// Convert pictures to JPEG / PNG / WEBP, or into PDF.
import { $, $$, esc, FORMATS, canEncode, loadImage, drawImage, toBlob, freeCanvas, pageLayout, pdfLib, hookPicker, hookDrop,
  isImage, fileRow, listActions, showResults, ui, fmtBytes, baseName, plural, cleanName, nextFrame } from './util.js';

let root, formats = [], busy = false, U;
const items = [];
const PDF = { type: 'application/pdf', label: 'PDF', ext: 'pdf', lossy: true, hint: 'Each picture becomes a page, in the order shown.' };

export async function init(el) {
  root = el;
  U = ui($('.panel', root));
  hookPicker(root, isImage, add);
  hookDrop($('#img-drop'), isImage, add);
  hookDrop($('.list-wrap', root), isImage, add);
  $('[data-add]', root).onclick = () => $('input[type=file]', root).click();
  $('[data-clear]', root).onclick = () => { items.forEach(i => URL.revokeObjectURL(i.url)); items.length = 0; U.clear(); render(); };
  $('[data-sort]', root).onclick = () => { items.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true })); render(); };
  listActions($('#img-list'), items, render);

  // PDF first: it's what most people come for.
  formats = [PDF];
  for (const f of FORMATS) if (await canEncode(f.type)) formats.push(f);
  $('#img-format').innerHTML = formats.map((f, i) => `<option value="${i}">${f.label}</option>`).join('');
  $('#img-format').onchange = settings;
  $('#img-pdf-mode').onchange = settings;
  $('#img-page').onchange = settings;
  $('#img-q').oninput = () => { $('#img-q-val').textContent = `${$('#img-q').value}%`; };
  $('#img-margin').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', $('#img-margin')).forEach(x => x.setAttribute('aria-pressed', x === b));
  };
  $('#img-go').onclick = convert;
  settings();
  render();
}

/** Files dropped on the window, or pictures sent here by another tool. */
export function receive(files) {
  if (!Array.isArray(files)) {   // sent from the PDF tab: switch to PDF output
    if (files?.pdf && formats.length) { $('#img-format').value = '0'; settings(); }
    return;
  }
  const pics = files.filter(isImage);
  if (pics.length) add(pics);
}

async function add(files) {
  U.clear();
  for (const file of files) {
    if (items.some(i => i.file.name === file.name && i.file.size === file.size)) continue;
    const item = { file, url: URL.createObjectURL(file), w: 0, h: 0, state: '' };
    items.push(item);
    loadImage(file).then(({ w, h, url, converted }) => {
      item.w = w; item.h = h;
      if (converted) { URL.revokeObjectURL(item.url); item.url = url; } else URL.revokeObjectURL(url);   // HEIC: show the decoded copy
      render();
    })
      .catch(e => { item.state = e.message; render(); });
  }
  render();
}

const fmt = () => formats[+$('#img-format').value] || formats[0];

function settings() {
  const f = fmt(), isPdf = f === PDF, one = $('#img-pdf-mode').value === 'one';
  $('#img-hint').textContent = f.hint;
  $('#img-pdf').hidden = !isPdf;
  $('#img-q-row').hidden = !f.lossy;
  $('#img-orient-row').hidden = $('#img-page').value === 'fit';
  $('#img-name-row').hidden = !one;
  $('#img-name').placeholder = defaultName();
  render();
}

function defaultName() {
  if (!items.length) return 'Pictures';
  const first = baseName(items[0].file.name);
  return items.length === 1 ? first : `${first} and ${items.length - 1} more`;
}

function render() {
  const has = items.length > 0;
  $('#img-drop').hidden = has;
  $('.list-wrap', root).hidden = !has;
  $('.count', root).textContent = plural(items.length, 'picture');
  $('#img-list').innerHTML = items.map((it, i) => fileRow(i, items.length, it.url, it.file.name,
    [it.w ? `${it.w}×${it.h}` : '', fmtBytes(it.file.size)].filter(Boolean).join(' · '),
    it.state ? ` · <span class="st ${it.state.startsWith('✓') ? '' : 'bad'}">${esc(it.state)}</span>` : '')).join('');
  const f = fmt(), one = $('#img-pdf-mode').value === 'one';
  $('#img-go').disabled = !has || busy;
  $('#img-go').textContent = busy ? 'Working…'
    : !has ? (f === PDF ? 'Make PDF' : 'Convert')
    : f === PDF ? (one ? `Make PDF · ${plural(items.length, 'page')}` : `Make ${plural(items.length, 'PDF')}`)
    : `Convert ${plural(items.length, 'picture')} to ${f.label}`;
  $('#img-name').placeholder = defaultName();
}

function pdfOptions() {
  return {
    page: $('#img-page').value,
    orient: $('#img-orient').value,
    margin: +($('#img-margin [aria-pressed=true]')?.dataset.v ?? 18),
  };
}

async function convert() {
  if (busy || !items.length) return;
  busy = true; U.clear(); U.progress(0); render();
  const f = fmt(), q = +$('#img-q').value / 100, maxSide = +$('#img-size').value;
  const list = items.slice();
  list.forEach(i => { i.state = ''; });
  const outs = [], failed = [];
  try {
    if (f === PDF && $('#img-pdf-mode').value === 'one') {
      const blob = await buildPdf(list, q, maxSide, (i) => { U.progress(i / list.length); });
      const name = `${cleanName($('#img-name').value, defaultName())}.pdf`;
      outs.push({ blob, name });
      U.say(`Made ${name} · ${plural(list.length, 'page')} · ${fmtBytes(blob.size)}`);
    } else {
      for (let i = 0; i < list.length; i++) {
        const it = list[i];
        U.progress(i / list.length);
        try {
          const blob = f === PDF ? await buildPdf([it], q, maxSide) : await convertOne(it, f, q, maxSide);
          outs.push({ blob, name: `${baseName(it.file.name)}.${f.ext}`, thumb: f === PDF ? null : it.url });
          it.state = `✓ ${fmtBytes(blob.size)}`;
        } catch (e) { failed.push(it.file.name); it.state = e.message; }
        render();
        await nextFrame();
      }
      const before = list.reduce((s, i) => s + i.file.size, 0), after = outs.reduce((s, o) => s + o.blob.size, 0);
      U.say(`Converted ${plural(outs.length, 'picture')} to ${f.label}${outs.length ? ` · ${fmtBytes(before)} → ${fmtBytes(after)}` : ''}${failed.length ? `. ${failed.length} couldn’t be converted.` : ''}`, failed.length > 0);
    }
    if (outs.length) showResults(U.results, outs, outs.length > 1 ? 'Your files' : 'Your file', f === PDF ? 'PDFs' : `Pictures ${f.label}`);
  } catch (e) {
    U.say(e.message, true);
  } finally {
    busy = false; U.progress(null); render();
  }
}

async function convertOne(it, f, q, maxSide) {
  const { img, url, w, h } = await loadImage(it.file);
  const c = drawImage(img, w, h, maxSide, f.white);
  URL.revokeObjectURL(url);
  try { return await toBlob(c, f.type, f.lossy ? q : undefined); } finally { freeCanvas(c); }
}

async function buildPdf(list, q, maxSide, step) {
  const { PDFDocument } = await pdfLib();
  const doc = await PDFDocument.create();
  doc.setCreator('Convertly'); doc.setProducer('Convertly');
  const opts = pdfOptions();
  for (let i = 0; i < list.length; i++) {
    step?.(i);
    const { img, url, w, h } = await loadImage(list[i].file);
    const c = drawImage(img, w, h, maxSide || 4000, true);
    URL.revokeObjectURL(url);
    const jpg = await doc.embedJpg(new Uint8Array(await (await toBlob(c, 'image/jpeg', q)).arrayBuffer()));
    freeCanvas(c);
    const L = pageLayout(w, h, opts);
    const page = doc.addPage([L.pw, L.ph]);
    page.drawImage(jpg, { x: L.x, y: L.y, width: L.w, height: L.h });
    await nextFrame();
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}
