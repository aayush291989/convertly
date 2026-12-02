// Straighten a photo of a page: drag four corners onto the page's edges, and the picture is
// flattened into a rectangle (a perspective correction, like a document scanner).
import { $, loadImage, makeCanvas, freeCanvas, MAX_AREA } from './util.js';
import { findPage } from './detect.js';

export const FULL = () => [[0, 0], [1, 0], [1, 1], [0, 1]];
export const isPlain = a => !a || (a.turns % 4 === 0 && a.pts.every((p, i) => p[0] === FULL()[i][0] && p[1] === FULL()[i][1]));

// ---------- the maths

/** Turns the source picture by quarter turns (clockwise). */
export function rotated(src, w, h, turns) {
  const t = ((turns % 4) + 4) % 4;
  const o = makeCanvas(t % 2 ? h : w, t % 2 ? w : h), ctx = o.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(o.width / 2, o.height / 2);
  ctx.rotate(t * Math.PI / 2);
  ctx.drawImage(src, -w / 2, -h / 2, w, h);
  return o;
}

/** Puts corners in top-left, top-right, bottom-right, bottom-left order, whatever order they were dragged into. */
function ordered(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const byAngle = pts.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // byAngle starts near the left (angle -π) and goes clockwise on screen; start at the top-left one.
  let start = 0, best = Infinity;
  byAngle.forEach((p, i) => { const d = p[0] + p[1]; if (d < best) { best = d; start = i; } });
  return [0, 1, 2, 3].map(i => byAngle[(start + i) % 4]);
}

/** Maps the unit square onto a four-sided shape (Heckbert's square-to-quad projection). */
function squareToQuad([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  return { a: x1 - x0 + g * x1, b: x3 - x0 + h * x3, c: x0, d: y1 - y0 + g * y1, e: y3 - y0 + h * y3, f: y0, g, h };
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** Flattens the area inside the corners (given 0–1 across the turned picture) into a rectangle. */
export function warp(src, pts, maxSide = 0) {
  const W = src.width, H = src.height;
  const q = ordered(pts).map(([x, y]) => [x * W, y * H]);
  let ow = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), oh = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  let k = 1;
  if (maxSide && Math.max(ow, oh) > maxSide) k = maxSide / Math.max(ow, oh);
  if (ow * oh * k * k > MAX_AREA) k = Math.sqrt(MAX_AREA / (ow * oh));
  ow = Math.max(1, Math.round(ow * k)); oh = Math.max(1, Math.round(oh * k));

  const m = squareToQuad(q);
  const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const out = makeCanvas(ow, oh), octx = out.getContext('2d');
  const img = octx.createImageData(ow, oh), od = img.data;
  const W1 = W - 1, H1 = H - 1;
  for (let y = 0, o = 0; y < oh; y++) {
    const v = (y + 0.5) / oh;
    for (let x = 0; x < ow; x++, o += 4) {
      const u = (x + 0.5) / ow;
      const z = m.g * u + m.h * v + 1;
      let sx = (m.a * u + m.b * v + m.c) / z - 0.5, sy = (m.d * u + m.e * v + m.f) / z - 0.5;
      sx = sx < 0 ? 0 : sx > W1 ? W1 : sx; sy = sy < 0 ? 0 : sy > H1 ? H1 : sy;
      const x0 = sx | 0, y0 = sy | 0, x1 = x0 < W1 ? x0 + 1 : x0, y1 = y0 < H1 ? y0 + 1 : y0;
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * W + x0) * 4, i10 = (y0 * W + x1) * 4, i01 = (y1 * W + x0) * 4, i11 = (y1 * W + x1) * 4;
      for (let c = 0; c < 4; c++) {
        const top = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
        const bot = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
        od[o + c] = top + (bot - top) * fy;
      }
    }
  }
  octx.putImageData(img, 0, 0);
  return out;
}

/** The picture as it should be converted: turned and flattened if the person adjusted it. */
export function renderAdjusted(img, w, h, adj, maxSide = 0) {
  // Work at a size the phone can handle, a little above the size we need.
  const cap = Math.min(1, Math.sqrt(MAX_AREA / (w * h)), maxSide ? (maxSide * 1.5) / Math.max(w, h) : 1);
  const sw = Math.max(1, Math.round(w * cap)), sh = Math.max(1, Math.round(h * cap));
  const turned = rotated(img, sw, sh, adj.turns);
  const pts = adj.pts;
  if (pts.every((p, i) => p[0] === FULL()[i][0] && p[1] === FULL()[i][1])) return turned;
  const out = warp(turned, pts, maxSide);
  freeCanvas(turned);
  return out;
}

// ---------- the screen

let dlg, stage, canvas, svg, loupe, lctx, state, img, done, drag = null, box = { x: 0, y: 0, w: 1, h: 1 };

function build() {
  dlg = document.createElement('dialog');
  dlg.className = 'adj';
  dlg.setAttribute('aria-label', 'Adjust corners');
  dlg.innerHTML = `
    <header class="adj-top">
      <button class="btn sm ghost" data-a="cancel">Cancel</button>
      <b>Adjust corners</b>
      <button class="btn sm primary" data-a="done">Done</button>
    </header>
    <div class="adj-stage">
      <canvas></canvas>
      <svg class="adj-svg">
        <path class="shade" fill-rule="evenodd"/>
        <polygon class="edge"/>
        ${[0, 1, 2, 3].map(i => `<g class="h" data-i="${i}" tabindex="0" role="slider" aria-label="${['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'][i]} corner">
          <circle class="hit" r="26"/><circle class="dot" r="11"/></g>`).join('')}
      </svg>
      <div class="loupe" hidden><canvas width="240" height="240"></canvas></div>
      <p class="adj-msg" hidden></p>
    </div>
    <footer class="adj-bar">
      <button class="tool-b" data-a="rotl" aria-label="Turn left"><svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v5h5"/></svg><span>Turn</span></button>
      <button class="tool-b" data-a="auto" aria-label="Find the page automatically"><svg viewBox="0 0 24 24"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M12 8.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"/></svg><span>Find page</span></button>
      <button class="tool-b" data-a="reset" aria-label="Use the whole photo"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg><span>Whole</span></button>
    </footer>`;
  document.body.appendChild(dlg);
  stage = $('.adj-stage', dlg); canvas = $('canvas', stage); svg = $('.adj-svg', dlg);
  loupe = $('.loupe', dlg); lctx = $('canvas', loupe).getContext('2d');

  dlg.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'cancel') finish(null);
    if (a === 'done') finish({ turns: ((state.turns % 4) + 4) % 4, pts: state.pts.map(p => p.slice()) });
    if (a === 'rotl') { state.turns -= 1; state.pts = state.pts.map(([x, y]) => [y, 1 - x]); state.pts = [1, 2, 3, 0].map(i => state.pts[i]); preview(); }
    if (a === 'reset') { state.pts = FULL(); draw(); say('Using the whole photo. Drag the corners to straighten a page.'); }
    if (a === 'auto') autoFind(true);
  });
  dlg.addEventListener('cancel', e => { e.preventDefault(); finish(null); });

  svg.addEventListener('pointerdown', e => {
    const g = e.target.closest('.h'); if (!g) return;
    e.preventDefault();
    const i = +g.dataset.i, p = toScreen(state.pts[i]);
    drag = { i, id: e.pointerId, dx: p.x - e.clientX, dy: p.y - e.clientY };   // keep the grab offset so the corner doesn't jump
    try { svg.setPointerCapture(e.pointerId); } catch {}
    g.classList.add('on');
    move(e);
  });
  svg.addEventListener('pointermove', e => { if (drag && e.pointerId === drag.id) move(e); });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    svg.querySelector(`.h[data-i="${drag.i}"]`).classList.remove('on');
    drag = null; loupe.hidden = true;
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('keydown', e => {
    const g = e.target.closest('.h'); if (!g) return;
    const step = e.shiftKey ? 0.02 : 0.004, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const p = state.pts[+g.dataset.i];
    p[0] = clamp(p[0] + d[0]); p[1] = clamp(p[1] + d[1]);
    draw();
  });
  addEventListener('resize', () => dlg.open && layout());
}

const clamp = v => Math.min(1, Math.max(0, v));
const toScreen = ([x, y]) => { const r = svg.getBoundingClientRect(); return { x: r.left + box.x + x * box.w, y: r.top + box.y + y * box.h }; };

function move(e) {
  const r = svg.getBoundingClientRect();
  const p = state.pts[drag.i];
  p[0] = clamp((e.clientX + drag.dx - r.left - box.x) / box.w);
  p[1] = clamp((e.clientY + drag.dy - r.top - box.y) / box.h);
  draw();
  showLoupe(p);
}

/** A magnified view of the corner being dragged, so a finger doesn't hide it. */
function showLoupe([x, y]) {
  const L = 240, zoom = 3, sx = x * canvas.width, sy = y * canvas.height, span = L / zoom / (box.w / canvas.width);
  lctx.fillStyle = '#000'; lctx.fillRect(0, 0, L, L);
  lctx.drawImage(canvas, sx - span / 2, sy - span / 2, span, span, 0, 0, L, L);
  lctx.strokeStyle = '#ff540d'; lctx.lineWidth = 3;
  lctx.beginPath(); lctx.moveTo(L / 2, L / 2 - 26); lctx.lineTo(L / 2, L / 2 + 26); lctx.moveTo(L / 2 - 26, L / 2); lctx.lineTo(L / 2 + 26, L / 2); lctx.stroke();
  loupe.hidden = false;
  loupe.classList.toggle('right', x < 0.5 && y < 0.5);   // stay out from under the finger
}

function layout() {
  const r = stage.getBoundingClientRect(), pad = 28;
  const k = Math.min((r.width - pad * 2) / canvas.width, (r.height - pad * 2) / canvas.height);
  box = { w: canvas.width * k, h: canvas.height * k };
  box.x = (r.width - box.w) / 2; box.y = (r.height - box.h) / 2;
  Object.assign(canvas.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
  svg.setAttribute('viewBox', `0 0 ${r.width} ${r.height}`);
  draw();
}

function draw() {
  const P = state.pts.map(([x, y]) => [box.x + x * box.w, box.y + y * box.h]);
  const poly = P.map(p => p.join(',')).join(' ');
  $('.edge', svg).setAttribute('points', poly);
  $('.shade', svg).setAttribute('d', `M${box.x},${box.y}h${box.w}v${box.h}h${-box.w}z M${P.map(p => p.join(',')).join(' L')}z`);
  svg.querySelectorAll('.h').forEach((g, i) => g.setAttribute('transform', `translate(${P[i][0]},${P[i][1]})`));
}

function preview() {
  const k = Math.min(1, 1600 / Math.max(img.w, img.h));
  const t = rotated(img.img, Math.round(img.w * k), Math.round(img.h * k), state.turns);
  canvas.width = t.width; canvas.height = t.height;
  canvas.getContext('2d').drawImage(t, 0, 0);
  freeCanvas(t);
  layout();
}

function finish(result) {
  dlg.close();
  document.documentElement.classList.remove('adj-open');
  if (img) { URL.revokeObjectURL(img.url); img = null; }
  done?.(result); done = null;
}

/** Opens the corner screen for a file. Resolves to { turns, pts } or null if cancelled. */
function say(text) { const m = $('.adj-msg', dlg); m.textContent = text; m.hidden = !text; }

/** Looks for the page and moves the corners onto it. */
function autoFind(asked) {
  const found = findPage(canvas);
  if (found) { state.pts = found.pts; draw(); say('Found the page. Check the corners, then tap Done.'); }
  else say(asked ? 'Couldn’t find the page’s edges here. Drag the corners onto them.' : 'Drag the 4 corners onto the edges of the page.');
}

export async function adjustPhoto(file, current) {
  if (!dlg) build();
  state = current ? { turns: current.turns, pts: current.pts.map(p => p.slice()) } : { turns: 0, pts: FULL() };
  img = await loadImage(file);
  document.documentElement.classList.add('adj-open');
  dlg.showModal();
  document.activeElement?.blur();   // no focus ring on Cancel when it opens
  preview();
  if (current) say('Drag the corners to change them.'); else autoFind(false);
  return new Promise(res => { done = res; });
}
