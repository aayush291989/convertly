import { saveAs, viewFile } from './files.js';
// Shared helpers for every tool.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtBytes = n => n < 1024 ? `${Math.round(n)} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(1)} GB`;
export const fmtTime = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
export const baseName = n => n.replace(/\.[^.]+$/, '') || 'file';
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const once = (el, ev) => new Promise((res, rej) => {
  const ok = () => { el.removeEventListener('error', bad); res(); };
  const bad = () => { el.removeEventListener(ev, ok); rej(new Error('media error')); };
  el.addEventListener(ev, ok, { once: true });
  el.addEventListener('error', bad, { once: true });
});
export const cleanName = (s, fallback) => {
  const t = (s || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\.pdf$/i, '');
  return t || fallback;
};
export const nextFrame = () => new Promise(r => setTimeout(r, 0));

// ---- loading libraries only when a tool needs them
const scripts = {};
export function loadScript(src) {
  return scripts[src] ??= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Couldn’t load part of the app. Check your connection and try again.'));
    document.head.appendChild(s);
  });
}
export async function pdfLib() { await loadScript('vendor/pdf-lib.min.js'); return window.PDFLib; }
export async function pdfjs() {
  await loadScript('vendor/pdf.min.js');
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
  return window.pdfjsLib;
}

// ---- pictures
const isHeic = f => /\.(heic|heif)$/i.test(f.name) || /hei[cf]/i.test(f.type);
export const isImage = f => f.type.startsWith('image/') || isHeic(f);
export const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isVideo = f => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|mkv|avi|3gp)$/i.test(f.name);

/** Decodes a picture file. Browsers apply the camera's rotation automatically.
 *  HEIC photos (iPhone camera) open natively in Safari; elsewhere they are decoded with libheif. */
export async function loadImage(file) {
  try { return await openAsImage(file); }
  catch (e) {
    if (!isHeic(file) && !(await looksHeic(file))) throw new Error(`${file.name} couldn’t be opened as a picture.`);
  }
  try { return { ...(await openAsImage(await heicToJpeg(file))), converted: true }; }
  catch { throw new Error(`${file.name}: this HEIC photo couldn’t be opened. It may be damaged, or too large for this device.`); }
}
function openAsImage(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => res({ img, url, w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode')); };
    img.src = url;
  });
}
async function looksHeic(file) {   // some phones send HEIC with a .jpg name or no type
  const head = new TextDecoder('latin1').decode(new Uint8Array(await file.slice(4, 12).arrayBuffer()));
  return /^ftyp(hei[cxsm]|hev[cxm]|mif1|msf1)/.test(head);
}
const heicCache = new WeakMap();
let heicLib;
function heicToJpeg(file) {
  if (!heicCache.has(file)) {
    heicLib ||= import('../vendor/heic-to.min.js');
    const job = heicLib.then(({ heicTo }) => heicTo({ blob: file, type: 'image/jpeg', quality: 0.95 }));
    job.catch(() => heicCache.delete(file));
    heicCache.set(file, job);
  }
  return heicCache.get(file);
}

// Phones (especially iPhone) refuse canvases above ~16.7 million pixels.
export const MAX_AREA = 16_000_000;
export function fitSize(w, h, maxSide = 0) {
  let k = 1;
  if (maxSide && Math.max(w, h) > maxSide) k = maxSide / Math.max(w, h);
  if (w * h * k * k > MAX_AREA) k = Math.sqrt(MAX_AREA / (w * h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
/** Draws a picture onto a canvas, optionally shrunk, optionally on white (for JPEG and PDF). */
export function drawImage(src, w, h, maxSide = 0, white = false) {
  const s = fitSize(w, h, maxSide);
  const c = makeCanvas(s.w, s.h);
  const ctx = c.getContext('2d');
  if (white) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, s.w, s.h); }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, s.w, s.h);
  return c;
}
export function toBlob(canvas, type, quality) {
  return new Promise((res, rej) => canvas.toBlob(b => b ? res(b) : rej(new Error('This picture is too large for this device.')), type, quality));
}
export function freeCanvas(c) { c.width = c.height = 0; }

/** Which picture formats this browser can write (Safari can't write WEBP on older versions). */
const encodeCache = {};
export async function canEncode(type) {
  if (type in encodeCache) return encodeCache[type];
  const b = await new Promise(r => makeCanvas(2, 2).toBlob(r, type, 0.8));
  return (encodeCache[type] = !!b && b.type === type);
}
export const FORMATS = [
  { type: 'image/jpeg', label: 'JPEG', ext: 'jpg', lossy: true, white: true, hint: 'Works everywhere. Transparent areas become white.' },
  { type: 'image/png', label: 'PNG', ext: 'png', lossy: false, white: false, hint: 'Sharp and lossless, keeps transparency. Bigger files.' },
  { type: 'image/webp', label: 'WEBP', ext: 'webp', lossy: true, white: false, hint: 'Smaller than JPEG at the same quality. Good for websites.' },
];

// ---- PDF page layout (points; 72 points = 1 inch)
export const PAGES = { a4: [595.28, 841.89], letter: [612, 792], legal: [612, 1008] };
export function pageLayout(iw, ih, { page = 'a4', orient = 'auto', margin = 18 }) {
  if (page === 'fit') {
    let w = iw * 0.75, h = ih * 0.75;
    const k = Math.min(1, (14000 - 2 * margin) / Math.max(w, h));
    w *= k; h *= k;
    return { pw: w + 2 * margin, ph: h + 2 * margin, x: margin, y: margin, w, h };
  }
  const [a, b] = PAGES[page];
  const land = orient === 'landscape' || (orient === 'auto' && iw > ih);
  const pw = land ? b : a, ph = land ? a : b;
  const s = Math.min((pw - 2 * margin) / iw, (ph - 2 * margin) / ih);
  const w = iw * s, h = ih * s;
  return { pw, ph, x: (pw - w) / 2, y: (ph - h) / 2, w, h };
}

// ---- getting files in
export function hookPicker(root, accept, onFiles) {
  const input = $('input[type=file]', root);
  $$('[data-pick]', root).forEach(b => b.addEventListener('click', () => input.click()));
  input.addEventListener('change', () => { const f = [...input.files].filter(accept); input.value = ''; if (f.length) onFiles(f); });
  return () => input.click();
}
export function hookDrop(el, accept, onFiles) {
  el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('over'); });
  el.addEventListener('dragleave', () => el.classList.remove('over'));
  el.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation(); el.classList.remove('over');
    const f = [...e.dataTransfer.files].filter(accept);
    if (f.length) onFiles(f);
  });
}

// ---- getting files out
export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
const asFiles = outs => outs.map(o => new File([o.blob], o.name, { type: o.blob.type || 'application/octet-stream' }));
export function canShare(outs) {
  try { return !!navigator.canShare && navigator.canShare({ files: asFiles(outs.slice(0, 1)) }); } catch { return false; }
}
export async function share(outs) {
  try { await navigator.share({ files: asFiles(outs) }); return true; }
  catch (e) { if (e.name !== 'AbortError') throw new Error('Sharing didn’t work here. Use Save instead.'); return false; }
}
export async function zip(outs) {
  const { zipSync } = await import('../vendor/fflate.js');
  const used = new Set(), entries = {};
  for (const o of outs) {
    let n = o.name, i = 2;
    while (used.has(n)) n = o.name.replace(/(\.[^.]+)?$/, ` ${i++}$1`);
    used.add(n);
    entries[n] = [new Uint8Array(await o.blob.arrayBuffer()), { level: 0 }];
  }
  return new Blob([zipSync(entries)], { type: 'application/zip' });
}

/** Called with every set of finished files (History keeps them). Returns a promise of true if kept. */
export const onResults = { fn: null };

/** Shows finished files with Save / Share buttons, plus "Save all as .zip" for several. */
export function showResults(box, outs, title, zipName = 'Convertly') {
  box.hidden = false;
  onResults.fn?.(outs).then(kept => {
    if (kept && box.isConnected && !box.hidden) box.insertAdjacentHTML('beforeend', '<p class="res-note">Also kept in <a href="#history">History</a> on this device.</p>');
  }).catch(() => {});
  const sharable = canShare(outs);
  box.innerHTML = `
    <div class="res-head"><b>${esc(title)}</b>
      <div class="row">
        ${outs.length > 1 ? '<button class="btn sm" data-a="zip">Save all (.zip)</button>' : ''}
        ${sharable ? `<button class="btn sm" data-a="share">Share${outs.length > 1 ? ' all' : ''}</button>` : ''}
      </div>
    </div>
    <ul class="res-list">${outs.map((o, i) => `
      <li>${o.thumb ? `<img src="${o.thumb}" alt="">` : `<span class="ph">${esc((o.name.split('.').pop() || '').toUpperCase())}</span>`}
        <span class="nm"><span>${esc(o.name)}</span><small>${fmtBytes(o.blob.size)}</small></span>
        <span class="res-acts"><button class="btn sm" data-a="open" data-i="${i}">Open</button><button class="btn sm primary" data-a="save" data-i="${i}">Save</button></span></li>`).join('')}
    </ul>`;
  box.onclick = async e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    try {
      const o = outs[+b.dataset.i];
      if (b.dataset.a === 'open') await viewFile(o.blob, o.name);
      if (b.dataset.a === 'save') await saveAs(o.blob, o.name);
      if (b.dataset.a === 'share') await share(outs);
      if (b.dataset.a === 'zip') { b.disabled = true; b.textContent = 'Zipping…'; const z = await zip(outs); b.disabled = false; b.textContent = 'Save all (.zip)'; await saveAs(z, `${zipName}.zip`); }
    } catch (err) { b.disabled = false; alertIn(box, err.message); }
  };
}
function alertIn(box, msg) {
  const p = box.parentElement.querySelector('.status');
  if (p) { p.textContent = msg; p.classList.add('bad'); }
}

/** Status line + progress bar helpers for a panel. */
export function ui(panel) {
  const st = $('.status', panel), bar = $('.progress', panel), fill = bar && $('i', bar), res = $('.results', panel);
  return {
    say(text, bad = false) { st.textContent = text; st.classList.toggle('bad', bad); },
    progress(p) { if (!bar) return; bar.hidden = p == null; fill.style.width = `${Math.round((p || 0) * 100)}%`; },
    clear() { st.textContent = ''; st.classList.remove('bad'); if (res) { res.hidden = true; res.innerHTML = ''; } if (bar) bar.hidden = true; },
    results: res,
  };
}

/** A row in a file list. */
export const ICON = {
  up: '<svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>',
  del: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  adjust: '<svg viewBox="0 0 24 24"><path d="M5 7l13-2 1 13-14 1z"/><circle cx="5" cy="7" r="1.6"/><circle cx="18" cy="5" r="1.6"/><circle cx="19" cy="18" r="1.6"/><circle cx="5" cy="19" r="1.6"/></svg>',
};
export function fileRow(i, count, thumb, name, detail, state = '', extra = '') {
  return `<li data-i="${i}">
    <span class="n">${i + 1}</span>
    ${thumb ? `<img src="${thumb}" alt="" loading="lazy">` : `<span class="ph">${esc((name.split('.').pop() || '').toUpperCase())}</span>`}
    <span class="nm"><b>${esc(name)}</b><small>${esc(detail)}${state}</small></span>
    <span class="acts">${extra}
      <button data-a="up" aria-label="Move up" ${i === 0 ? 'disabled' : ''}>${ICON.up}</button>
      <button data-a="down" aria-label="Move down" ${i === count - 1 ? 'disabled' : ''}>${ICON.down}</button>
      <button data-a="del" aria-label="Remove">${ICON.del}</button>
    </span></li>`;
}
export function listActions(listEl, arr, rerender) {
  listEl.addEventListener('click', e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const i = +b.closest('li').dataset.i;
    if (b.dataset.a === 'up' && i > 0) [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
    if (b.dataset.a === 'down' && i < arr.length - 1) [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]];
    if (b.dataset.a === 'del') { const [gone] = arr.splice(i, 1); gone?.url && URL.revokeObjectURL(gone.url); }
    rerender();
  });
}
