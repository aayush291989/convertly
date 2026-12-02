// History: every file Convertly makes is kept in this browser's own storage (IndexedDB),
// so people can find, save or share it again later. Nothing is uploaded.
import { $, $$, esc, fmtBytes, plural, download, canShare, share, makeCanvas, freeCanvas, toBlob, pdfjs, nextFrame } from './util.js';

const DB = 'convertly-history', META = 'meta', BLOBS = 'blobs';
const PREF = 'convertly-keep-history';

// ---------- storage

let dbp;
function db() {
  dbp ||= new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('This browser can’t keep a history.'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore(META, { keyPath: 'id', autoIncrement: true }).createIndex('at', 'at');
      d.createObjectStore(BLOBS);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const done = tx => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error); });
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function allMeta() {
  const d = await db();
  const list = await req(d.transaction(META).objectStore(META).getAll());
  return list.sort((a, b) => b.at - a.at || a.id - b.id);   // newest first; files made together stay in order
}
async function getBlob(id) { const d = await db(); return req(d.transaction(BLOBS).objectStore(BLOBS).get(id)); }
async function remove(ids) {
  const d = await db(), tx = d.transaction([META, BLOBS], 'readwrite');
  for (const id of ids) { tx.objectStore(META).delete(id); tx.objectStore(BLOBS).delete(id); }
  await done(tx);
}
async function put(meta, blob) {
  const d = await db(), tx = d.transaction([META, BLOBS], 'readwrite');
  const id = await req(tx.objectStore(META).add(meta));
  tx.objectStore(BLOBS).put(blob, id);
  await done(tx);
  return id;
}
async function setThumb(id, thumb) {
  const d = await db(), tx = d.transaction(META, 'readwrite'), s = tx.objectStore(META);
  const m = await req(s.get(id)); if (!m) return;
  m.thumb = thumb; s.put(m);
  await done(tx);
}

export const keeping = () => { try { return localStorage.getItem(PREF) !== 'off'; } catch { return true; } };
const setKeeping = on => { try { localStorage.setItem(PREF, on ? 'on' : 'off'); } catch {} };

/** Makes room by deleting the oldest files when the browser's space runs low. */
async function makeRoom(bytes) {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  if (!est?.quota) return true;
  if (bytes > est.quota * 0.5) return false;                    // too big to keep at all
  let free = est.quota * 0.8 - (est.usage || 0);
  if (free >= bytes) return true;
  const old = (await allMeta()).reverse();                       // oldest first
  const gone = [];
  for (const m of old) { if (free >= bytes) break; gone.push(m.id); free += m.size; }
  if (gone.length) await remove(gone);
  return free >= bytes;
}

let asked = false;
/** Keeps finished files. Called for every result; returns true if they were kept. */
export async function keep(outs, tool) {
  if (!keeping() || !outs?.length) return false;
  if (!asked) { asked = true; navigator.storage?.persist?.().catch(() => {}); }   // ask the browser not to clear it
  let kept = 0;
  const at = Date.now();
  for (const o of outs) {
    try {
      if (!(await makeRoom(o.blob.size))) continue;
      const id = await put({ name: o.name, type: o.blob.type || '', size: o.blob.size, at, tool, thumb: null }, o.blob);
      kept++;
      makeThumb(o.blob).then(t => t && setThumb(id, t)).then(() => root && !root.hidden && refresh()).catch(() => {});
    } catch { /* storage full or blocked: the file is still on screen to save */ }
  }
  if (root && !root.hidden) refresh();
  return kept > 0;
}

// ---------- thumbnails (small JPEGs, made in the background)

async function makeThumb(blob) {
  const t = blob.type;
  let src, w, h, cleanup = () => {};
  if (t.startsWith('image/')) {
    const bmp = await createImageBitmap(blob); src = bmp; w = bmp.width; h = bmp.height; cleanup = () => bmp.close?.();
  } else if (t === 'application/pdf') {
    const lib = await pdfjs();
    const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    const page = await pdf.getPage(1), vp0 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: 200 / Math.max(vp0.width, vp0.height) });
    const c = makeCanvas(Math.ceil(vp.width), Math.ceil(vp.height)), ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    pdf.destroy();
    src = c; w = c.width; h = c.height; cleanup = () => freeCanvas(c);
  } else if (t.startsWith('video/')) {
    const v = document.createElement('video'), url = URL.createObjectURL(blob);
    Object.assign(v, { muted: true, playsInline: true, preload: 'auto', src: url });
    try {
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 4000); });
      v.currentTime = Math.min(0.5, (v.duration || 1) / 3);
      await new Promise((res, rej) => { v.onseeked = res; setTimeout(res, 1500); });
    } catch { URL.revokeObjectURL(url); return null; }
    src = v; w = v.videoWidth; h = v.videoHeight; cleanup = () => { URL.revokeObjectURL(url); v.removeAttribute('src'); };
  } else return null;
  try {
    if (!w || !h) return null;
    const k = 160 / Math.max(w, h), c = makeCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const b = await toBlob(c, 'image/jpeg', 0.75); freeCanvas(c);
    return b;
  } finally { cleanup(); }
}

// ---------- the screen

let root, list = [], filter = 'all', query = '', urls = [];
const KINDS = {
  pdf: m => m.type === 'application/pdf',
  pics: m => m.type.startsWith('image/'),
  media: m => m.type.startsWith('video/') || m.type.startsWith('audio/'),
};
const kindLabel = m => m.type === 'application/pdf' ? 'PDF' : (m.name.split('.').pop() || '').toUpperCase();

export function init(el) {
  root = el;
  $('#hist-filter').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    filter = b.dataset.v;
    $$('#hist-filter button').forEach(x => x.setAttribute('aria-pressed', x === b));
    render();
  };
  $('#hist-search').oninput = e => { query = e.target.value.trim().toLowerCase(); render(); };
  $('#hist-keep').checked = keeping();
  $('#hist-keep').onchange = e => { setKeeping(e.target.checked); $('#hist-off').hidden = e.target.checked; note(); };
  $('#hist-clear').onclick = async () => {
    if (!list.length) return;
    if (!confirm(`Delete all ${plural(list.length, 'file')} from History on this device? This can’t be undone.`)) return;
    await remove(list.map(m => m.id));
    refresh();
  };
  $('#hist-list').onclick = onAction;
  refresh();
}
export function receive() {}
export function shown() { refresh(); }

async function refresh() {
  if (!root) return;
  try { list = await allMeta(); }
  catch (e) { list = []; $('#hist-status').textContent = e.message; }
  render();
  note();
}

async function note() {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const used = list.reduce((s, m) => s + m.size, 0);
  $('#hist-usage').textContent = list.length
    ? `${plural(list.length, 'file')} · ${fmtBytes(used)}${est?.quota ? ` of about ${fmtBytes(est.quota * 0.8)} available` : ''}`
    : 'No files yet.';
  $('#hist-clear').disabled = !list.length;
  $('#hist-off').hidden = keeping();
}

function dayLabel(t) {
  const d = new Date(t), today = new Date(); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const diff = Math.round((today - day) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: diff < 7 ? 'long' : undefined, day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

function render() {
  urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
  const shown = list.filter(m => (filter === 'all' || KINDS[filter](m)) && (!query || m.name.toLowerCase().includes(query)));
  $('#hist-empty').hidden = list.length > 0;
  $('#hist-main').hidden = list.length === 0;
  $('#hist-count').textContent = shown.length === list.length ? plural(list.length, 'file') : `${shown.length} of ${list.length}`;
  const sharable = canShare([{ blob: new Blob(['x'], { type: 'application/pdf' }), name: 'x.pdf' }]);
  let last = '', html = '';
  for (const m of shown) {
    const day = dayLabel(m.at);
    if (day !== last) { html += `<li class="day">${esc(day)}</li>`; last = day; }
    let thumb = `<span class="ph">${esc(kindLabel(m))}</span>`;
    if (m.thumb) { const u = URL.createObjectURL(m.thumb); urls.push(u); thumb = `<img src="${u}" alt="">`; }
    const time = new Date(m.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    html += `<li class="hf" data-id="${m.id}">
      <button class="th" data-a="open" aria-label="Open ${esc(m.name)}">${thumb}</button>
      <span class="nm"><b>${esc(m.name)}</b><small>${esc(kindLabel(m))} · ${fmtBytes(m.size)} · ${esc(m.tool || '')} · ${time}</small></span>
      <span class="acts">
        <button data-a="save" aria-label="Save ${esc(m.name)}" title="Save"><svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg></button>
        ${sharable ? `<button data-a="share" aria-label="Share ${esc(m.name)}" title="Share"><svg viewBox="0 0 24 24"><path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg></button>` : ''}
        <button data-a="del" aria-label="Delete ${esc(m.name)}" title="Delete"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/></svg></button>
      </span></li>`;
  }
  $('#hist-list').innerHTML = html || `<li class="none">No files match.</li>`;
}

async function onAction(e) {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const id = +b.closest('li').dataset.id, m = list.find(x => x.id === id); if (!m) return;
  const st = $('#hist-status'); st.textContent = ''; st.classList.remove('bad');
  try {
    if (b.dataset.a === 'del') { await remove([id]); list = list.filter(x => x.id !== id); render(); note(); return; }
    const blob = await getBlob(id);
    if (!blob) throw new Error('This file is no longer on this device.');
    if (b.dataset.a === 'save') download(blob, m.name);
    if (b.dataset.a === 'share') await share([{ blob, name: m.name }]);
    if (b.dataset.a === 'open') open(blob, m);
  } catch (err) { st.textContent = err.message; st.classList.add('bad'); }
}

/** Shows a file full screen: pictures, videos and sound play here; PDFs open in the browser's viewer. */
function open(blob, m) {
  const url = URL.createObjectURL(blob);
  if (m.type === 'application/pdf') {
    const w = window.open(url, '_blank');
    if (!w) download(blob, m.name);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  const dlg = $('#hist-view'), body = $('.view-body', dlg);
  body.innerHTML = m.type.startsWith('image/') ? `<img src="${url}" alt="${esc(m.name)}">`
    : m.type.startsWith('video/') ? `<video src="${url}" controls playsinline autoplay></video>`
    : m.type.startsWith('audio/') ? `<audio src="${url}" controls autoplay></audio>`
    : `<p>No preview for this file. Use Save.</p>`;
  $('.view-name', dlg).textContent = m.name;
  dlg.onclose = () => { body.innerHTML = ''; URL.revokeObjectURL(url); };
  dlg.showModal();
  document.activeElement?.blur();
}
