// Edit one picture: rotate, flip, crop, adjust light and colour, filters, then save.
import { $, $$, FORMATS, canEncode, loadImage, drawImage, makeCanvas, toBlob, freeCanvas, fitSize, hookPicker, hookDrop,
  isImage, showResults, ui, baseName, fmtBytes } from './util.js';

const SLIDERS = [
  { k: 'exposure', label: 'Exposure', min: -2, max: 2, step: 0.05, n: 0 },
  { k: 'brightness', label: 'Brightness', min: -0.4, max: 0.4, step: 0.01, n: 0 },
  { k: 'contrast', label: 'Contrast', min: 0.5, max: 1.5, step: 0.01, n: 1 },
  { k: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.01, n: 1 },
  { k: 'warmth', label: 'Warmth', min: -1, max: 1, step: 0.02, n: 0 },
  { k: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.02, n: 0 },
];
const FILTERS = [['none', 'Original'], ['vivid', 'Vivid'], ['warm', 'Golden'], ['cool', 'Cool'], ['mono', 'Mono'], ['noir', 'Noir'], ['sepia', 'Sepia'], ['fade', 'Fade']];
const FULL = { x: 0, y: 0, w: 1, h: 1 };
const fresh = () => ({ turns: 0, flipH: false, flipV: false, crop: { ...FULL }, filter: 'none',
  ...Object.fromEntries(SLIDERS.map(s => [s.k, s.n])) });

let root, U, src = null, base = null, s = fresh(), cropping = false, aspect = 'free', formats = [], queued = false, drag = null;
let canvas, stage, cropEl, box;

export async function init(el) {
  root = el;
  U = ui($('#ed-panel'));
  canvas = $('#ed-canvas'); stage = $('#ed-stage'); cropEl = $('#ed-crop'); box = $('.box', cropEl);
  const pick = hookPicker(root, isImage, f => open(f[0]));
  hookDrop($('#ed-drop'), isImage, f => open(f[0]));
  hookDrop(stage, isImage, f => open(f[0]));

  $('#ed-sliders').innerHTML = SLIDERS.map(x => `
    <label class="slider">${x.label}<output data-k="${x.k}" title="Tap to reset">0</output>
      <input type="range" data-k="${x.k}" min="${x.min}" max="${x.max}" step="${x.step}" value="${x.n}"></label>`).join('');
  $('#ed-sliders').addEventListener('input', e => { const k = e.target.dataset.k; if (k) { s[k] = +e.target.value; syncSliders(); schedule(); } });
  $('#ed-sliders').addEventListener('click', e => {
    if (e.target.tagName !== 'OUTPUT') return;
    const x = SLIDERS.find(z => z.k === e.target.dataset.k); s[x.k] = x.n; syncSliders(); schedule();
  });
  $('#ed-filters').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    s.filter = b.dataset.f; syncFilters(); schedule();
  });

  $('.ed-bar', root).addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'rotl' || a === 'rotr') { s.turns += a === 'rotl' ? -1 : 1; s.crop = { ...FULL }; if (aspect !== 'free') setAspect(aspect); }
    if (a === 'fliph') { s.flipH = !s.flipH; s.crop.x = 1 - s.crop.x - s.crop.w; }
    if (a === 'flipv') { s.flipV = !s.flipV; s.crop.y = 1 - s.crop.y - s.crop.h; }
    if (a === 'crop') setCropping(!cropping);
    if (a === 'reset') { s = fresh(); aspect = 'free'; setCropping(false); syncAll(); }
    if (a === 'open') pick();
    if (a && a !== 'compare') schedule();
  });
  const cmp = $('[data-a=compare]', root);
  const showOrig = on => { if (!base) return; $('#ed-badge').hidden = !on; if (on) { cropEl.hidden = true; paint(base); } else { setCropping(cropping); schedule(); } };
  cmp.addEventListener('pointerdown', e => { e.preventDefault(); showOrig(true); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => cmp.addEventListener(ev, () => !$('#ed-badge').hidden && showOrig(false)));

  $('#ed-aspects').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { setAspect(b.dataset.r); schedule(); } });
  cropEl.addEventListener('pointerdown', startDrag);
  cropEl.addEventListener('pointermove', moveDrag);
  cropEl.addEventListener('pointerup', () => { drag = null; });
  cropEl.addEventListener('pointercancel', () => { drag = null; });
  addEventListener('resize', () => cropping && placeCrop());

  for (const f of FORMATS) if (await canEncode(f.type)) formats.push(f);
  $('#ed-format').innerHTML = formats.map((f, i) => `<option value="${i}">${f.label}</option>`).join('');
  $('#ed-format').onchange = syncSave;
  $('#ed-scale').onchange = syncSave;
  $('#ed-q').oninput = () => { $('#ed-q-val').textContent = `${$('#ed-q').value}%`; };
  $('#ed-go').onclick = save;
  syncAll();
}

export function receive(files) { const f = files.find(isImage); if (f) open(f); }

async function open(file) {
  U.clear();
  try {
    const loaded = await loadImage(file);
    if (src) URL.revokeObjectURL(src.url);
    src = { file, ...loaded };
    base = drawImage(loaded.img, loaded.w, loaded.h, 1400);
    s = fresh(); aspect = 'free';
    const t = /png|webp/.test(file.type) ? formats.findIndex(f => f.type === file.type) : 0;
    $('#ed-format').value = String(Math.max(0, t));
    $('#ed-drop').hidden = true; $('#ed-main').hidden = false;
    setCropping(false);
    syncAll();
    filterThumbs(loaded);
    schedule();
  } catch (e) { U.say(e.message, true); }
}

// ---------- drawing
function oriented(c) {
  const t = ((s.turns % 4) + 4) % 4, w = c.width, h = c.height;
  const o = makeCanvas(t % 2 ? h : w, t % 2 ? w : h), ctx = o.getContext('2d');
  ctx.translate(o.width / 2, o.height / 2);
  ctx.scale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  ctx.rotate(t * Math.PI / 2);
  ctx.drawImage(c, -w / 2, -h / 2);
  return o;
}
function cropped(o) {
  const c = s.crop;
  if (c.x === 0 && c.y === 0 && c.w === 1 && c.h === 1) return o;
  const sx = Math.round(c.x * o.width), sy = Math.round(c.y * o.height);
  const sw = Math.max(1, Math.round(c.w * o.width)), sh = Math.max(1, Math.round(c.h * o.height));
  const out = makeCanvas(sw, sh);
  out.getContext('2d').drawImage(o, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}
const neutral = st => st.filter === 'none' && SLIDERS.every(x => st[x.k] === x.n);

/** Light, colour, filter and vignette, applied to the pixels. */
function adjust(c, st) {
  if (neutral(st)) return c;
  const w = c.width, h = c.height, ctx = c.getContext('2d', { willReadFrequently: true });
  const id = ctx.getImageData(0, 0, w, h), d = id.data;
  const ev = 2 ** st.exposure, br = st.brightness * 255, ct = st.contrast, sat = st.saturation, warm = st.warmth * 28, vig = st.vignette, F = st.filter;
  const cx = w / 2, cy = h / 2, rmax = Math.hypot(cx, cy);
  for (let y = 0; y < h; y++) {
    const dy = (y - cy) ** 2;
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      let r = d[i] * ev, g = d[i + 1] * ev, b = d[i + 2] * ev;
      r = (r - 128) * ct + 128 + br; g = (g - 128) * ct + 128 + br; b = (b - 128) * ct + 128 + br;
      let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
      r += warm; g += warm * 0.25; b -= warm;
      if (F !== 'none') {
        l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        switch (F) {
          case 'vivid': r = (l + (r - l) * 1.35 - 128) * 1.1 + 128; g = (l + (g - l) * 1.35 - 128) * 1.1 + 128; b = (l + (b - l) * 1.35 - 128) * 1.1 + 128; break;
          case 'warm': r = r * 1.06 + 10; g = g * 1.01 + 4; b = b * 0.88; break;
          case 'cool': r = r * 0.92; g = g * 1.0; b = b * 1.08 + 10; break;
          case 'mono': r = g = b = l; break;
          case 'noir': r = g = b = (l - 128) * 1.4 + 128; break;
          case 'sepia': { const R = r, G = g, B = b; r = 0.393 * R + 0.769 * G + 0.189 * B; g = 0.349 * R + 0.686 * G + 0.168 * B; b = 0.272 * R + 0.534 * G + 0.131 * B; break; }
          case 'fade': r = (l + (r - l) * 0.75) * 0.82 + 30; g = (l + (g - l) * 0.75) * 0.82 + 30; b = (l + (b - l) * 0.75) * 0.82 + 34; break;
        }
      }
      if (vig) {
        const dist = Math.sqrt((x - cx) ** 2 + dy) / rmax, k = Math.max(0, (dist - 0.4) / 0.6);
        const f = 1 - vig * 0.85 * k * k;
        r *= f; g *= f; b *= f;
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

function paint(c) {
  canvas.width = c.width; canvas.height = c.height;
  canvas.getContext('2d').drawImage(c, 0, 0);
}
function schedule() {
  if (queued || !base) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const o = oriented(base);
    const out = cropping ? o : cropped(o);
    paint(adjust(out === base ? drawImage(base, base.width, base.height) : out, s));
    if (cropping) placeCrop();
    syncSave();
  });
}

// ---------- crop box
function setCropping(on) {
  cropping = on && !!base;
  $('[data-a=crop]', root).setAttribute('aria-pressed', cropping);
  $('[data-a=crop]', root).textContent = cropping ? 'Done' : 'Crop';
  $('#ed-aspects').hidden = !cropping;
  cropEl.hidden = !cropping;
  syncAspects();
}
function orientedSize() {
  if (!base) return { w: 1, h: 1 };
  return s.turns % 2 ? { w: base.height, h: base.width } : { w: base.width, h: base.height };
}
/** Crop shape in 0–1 units, or null for free. */
function normAspect() {
  if (aspect === 'free') return null;
  const o = orientedSize(), r = aspect === 'orig' ? o.w / o.h : +aspect;
  return r * o.h / o.w;
}
function setAspect(a) {
  aspect = a;
  const ar = normAspect();
  if (ar) {
    let w = 1, h = 1 / ar;
    if (h > 1) { h = 1; w = ar; }
    w *= 0.9; h *= 0.9;
    s.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
  }
  syncAspects();
}
function placeCrop() {
  const cr = canvas.getBoundingClientRect(), sr = stage.getBoundingClientRect();
  Object.assign(cropEl.style, { left: `${cr.left - sr.left}px`, top: `${cr.top - sr.top}px`, width: `${cr.width}px`, height: `${cr.height}px` });
  const c = s.crop;
  Object.assign(box.style, { left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%` });
}
function startDrag(e) {
  const t = e.target.dataset.c; if (t == null) return;
  e.preventDefault();
  cropEl.setPointerCapture(e.pointerId);
  drag = { t, x: e.clientX, y: e.clientY, start: { ...s.crop } };
}
function moveDrag(e) {
  if (!drag) return;
  const r = cropEl.getBoundingClientRect();
  const dx = (e.clientX - drag.x) / r.width, dy = (e.clientY - drag.y) / r.height, c0 = drag.start;
  if (drag.t === 'move') {
    s.crop = { ...c0, x: Math.min(Math.max(0, c0.x + dx), 1 - c0.w), y: Math.min(Math.max(0, c0.y + dy), 1 - c0.h) };
  } else {
    const k = +drag.t, corner = n => ({ x: n % 2 ? c0.x + c0.w : c0.x, y: n < 2 ? c0.y : c0.y + c0.h });
    const a = corner(3 - k), m = corner(k);
    const p = { x: Math.min(Math.max(0, m.x + dx), 1), y: Math.min(Math.max(0, m.y + dy), 1) };
    s.crop = cornerRect(a, p, normAspect());
  }
  placeCrop();
}
function cornerRect(a, p, ar) {
  const sx = p.x < a.x ? -1 : 1, sy = p.y < a.y ? -1 : 1;
  const maxW = sx < 0 ? a.x : 1 - a.x, maxH = sy < 0 ? a.y : 1 - a.y;
  let w = Math.min(Math.max(Math.abs(p.x - a.x), 0.05), maxW), h = Math.min(Math.max(Math.abs(p.y - a.y), 0.05), maxH);
  if (ar) {
    if (w / h > ar) w = h * ar; else h = w / ar;
    if (w > maxW) { w = maxW; h = w / ar; }
    if (h > maxH) { h = maxH; w = h * ar; }
  }
  return { x: sx < 0 ? a.x - w : a.x, y: sy < 0 ? a.y - h : a.y, w, h };
}

// ---------- panel state
function syncSliders() {
  for (const x of SLIDERS) {
    $(`input[data-k=${x.k}]`, root).value = s[x.k];
    const pct = (s[x.k] - x.n) / (x.max - x.n) * 100;
    $(`output[data-k=${x.k}]`, root).textContent = Math.abs(pct) < 0.5 ? '0' : `${pct > 0 ? '+' : ''}${Math.round(pct)}`;
  }
}
function syncFilters() { $$('#ed-filters button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === s.filter)); }
function syncAspects() { $$('#ed-aspects button').forEach(b => b.setAttribute('aria-pressed', b.dataset.r === aspect)); }
function syncSave() {
  const f = formats[+$('#ed-format').value] || formats[0];
  $('#ed-q-row').hidden = !f?.lossy;
  $('#ed-go').disabled = !src;
  $('#ed-panel').style.opacity = src ? '' : '0.55';
  if (!src) { $('#ed-px').textContent = ''; return; }
  const full = fitSize(src.w, src.h), t = s.turns % 2;
  const w = (t ? full.h : full.w) * s.crop.w * +$('#ed-scale').value, h = (t ? full.w : full.h) * s.crop.h * +$('#ed-scale').value;
  $('#ed-px').textContent = `${Math.round(w)} × ${Math.round(h)} px`;
}
function syncAll() { syncSliders(); syncFilters(); syncAspects(); syncSave(); }

async function filterThumbs({ img, w, h }) {
  const tiny = drawImage(img, w, h, 160);
  $('#ed-filters').innerHTML = FILTERS.map(([f, label]) => {
    const c = adjust(drawImage(tiny, tiny.width, tiny.height), { ...fresh(), filter: f });
    return `<button type="button" data-f="${f}" aria-pressed="${f === s.filter}"><img src="${c.toDataURL('image/jpeg', 0.8)}" alt="">${label}</button>`;
  }).join('');
}

// ---------- save at full size
async function save() {
  if (!src) return;
  const btn = $('#ed-go');
  btn.disabled = true; btn.textContent = 'Saving…'; U.clear();
  await new Promise(r => setTimeout(r, 30));
  try {
    const f = formats[+$('#ed-format').value] || formats[0];
    const full = drawImage(src.img, src.w, src.h);
    let c = adjust(cropped(oriented(full)), s);
    freeCanvas(full);
    const k = +$('#ed-scale').value;
    if (k < 1 || f.white) {
      const out = makeCanvas(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k)));
      const ctx = out.getContext('2d');
      if (f.white) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height); }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(c, 0, 0, out.width, out.height);
      c = out;
    }
    const blob = await toBlob(c, f.type, f.lossy ? +$('#ed-q').value / 100 : undefined);
    const name = `${baseName(src.file.name)} edited.${f.ext}`;
    U.say(`Ready: ${c.width} × ${c.height} px · ${fmtBytes(blob.size)}`);
    showResults(U.results, [{ blob, name, thumb: URL.createObjectURL(blob) }], 'Your picture');
    freeCanvas(c);
  } catch (e) { U.say(e.message, true); }
  btn.textContent = 'Save picture'; btn.disabled = false;
}
