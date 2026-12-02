// Finds the corners of a page (paper, receipt, card) in a photo. No libraries.
// 1. Find the large, bright, colourless region that stands out from its surroundings (the paper).
// 2. Take its outline, and the biggest four-sided shape that fits it.
// 3. Sharpen each side against the real edge at a higher resolution, and meet the sides at the corners.
import { makeCanvas, freeCanvas } from './util.js';

const COARSE = 360, FINE = 1100;

/** Returns { pts: [[x,y]×4] from 0 to 1, top-left first, clockwise } or null if no page is found. */
export function findPage(src) {
  const W = src.width, H = src.height;
  if (!W || !H) return null;
  const small = grey(src, COARSE, true);
  const found = coarseQuad(small);
  if (!found) return null;
  const { quad, fill } = found;
  const fine = grey(src, FINE, false);
  const k = fine.w / small.w;
  const refined = refine(fine, quad.map(([x, y]) => [x * k, y * k]));
  // A real page has straight edges. Without them, only trust a shape that is almost exactly four-sided.
  if (!refined && fill < 0.95) return null;
  const pts = (refined || quad.map(([x, y]) => [x * k, y * k])).map(([x, y]) => [clamp01(x / fine.w), clamp01(y / fine.h)]);
  return { pts };
}

const clamp01 = v => Math.min(1, Math.max(0, v));

/** Shrinks the picture and turns it into one number per pixel. With `paper`, colourful pixels count as darker. */
function grey(src, max, paper) {
  const k = Math.min(1, max / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * k)), h = Math.max(8, Math.round(src.height * k));
  const c = makeCanvas(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  freeCanvas(c);
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    const luma = 0.299 * r + 0.587 * gg + 0.114 * b;
    g[j] = paper ? luma - 0.7 * (Math.max(r, gg, b) - Math.min(r, gg, b)) : luma;
  }
  blur(g, w, h, paper ? 2 : 1);
  return { g, w, h };
}

function blur(g, w, h, r) {
  const t = new Float32Array(g.length);
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let d = -r; d <= r; d++) { const xx = x + d; if (xx >= 0 && xx < w) { s += g[y * w + xx]; n++; } }
      t[y * w + x] = s / n;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let d = -r; d <= r; d++) { const yy = y + d; if (yy >= 0 && yy < h) { s += t[yy * w + x]; n++; } }
      g[y * w + x] = s / n;
    }
  }
}

/** Otsu's method: the brightness that best splits the picture into two groups. */
function otsu(g) {
  const hist = new Float64Array(256);
  for (const v of g) hist[Math.max(0, Math.min(255, v | 0))]++;
  const total = g.length;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; t = i; }
  }
  return t;
}

function morph(m, w, h, r, grow) {
  const out = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = grow ? 0 : 1;
    for (let dy = -r; dy <= r && v === (grow ? 0 : 1); dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      const p = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : m[yy * w + xx];
      if (grow ? p : !p) { v = grow ? 1 : 0; break; }
    }
    out[y * w + x] = v;
  }
  return out;
}

/** Tries a few brightness cut-offs (paper is usually the brightest thing) and keeps the best page. */
function coarseQuad(img) {
  const t = otsu(img.g);
  let top = 0; for (const v of img.g) if (v > top) top = v;
  let best = null;
  for (const f of [0, 0.35, 0.6]) {
    const r = quadAt(img, t + (top - t) * f);
    if (r && (!best || r.score > best.score)) best = r;
  }
  return best;
}

function quadAt({ g, w, h }, t) {
  let m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = g[i] > t ? 1 : 0;
  m = morph(morph(m, w, h, 1, false), w, h, 1, true);   // remove specks
  m = morph(morph(m, w, h, 2, true), w, h, 2, false);   // fill gaps from text and creases

  // Label connected bright regions.
  const label = new Int32Array(w * h), areas = [0], stack = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || label[i]) continue;
    const id = areas.length; let area = 0;
    stack.push(i); label[i] = id;
    while (stack.length) {
      const p = stack.pop(); area++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && m[p - 1] && !label[p - 1]) { label[p - 1] = id; stack.push(p - 1); }
      if (x < w - 1 && m[p + 1] && !label[p + 1]) { label[p + 1] = id; stack.push(p + 1); }
      if (y > 0 && m[p - w] && !label[p - w]) { label[p - w] = id; stack.push(p - w); }
      if (y < h - 1 && m[p + w] && !label[p + w]) { label[p + w] = id; stack.push(p + w); }
    }
    areas.push(area);
  }
  const total = w * h;
  const candidates = areas.map((a, id) => [a, id]).slice(1).filter(([a]) => a > total * 0.04).sort((a, b) => b[0] - a[0]).slice(0, 3);

  let best = null;
  for (const [area, id] of candidates) {
    const pts = [];
    for (let y = 0; y < h; y++) {
      let lo = -1, hi = -1;
      for (let x = 0; x < w; x++) if (label[y * w + x] === id) { if (lo < 0) lo = x; hi = x; }
      if (lo >= 0) { pts.push([lo, y]); if (hi !== lo) pts.push([hi + 1, y]); }
    }
    const hull = convexHull(pts);
    if (hull.length < 4) continue;
    const quad = biggestQuad(hull);
    const qa = polyArea(quad);
    if (qa < total * 0.04 || qa > total * 0.97) continue;          // too small to be the page, or the page already fills the photo
    if (!reasonable(quad)) continue;
    // A page fills its four-sided outline and doesn't spill out of it; a round or ragged blob does one or the other.
    let inside = 0;
    for (let i = 0; i < label.length; i++) if (label[i] === id && inQuad(quad, (i % w) + 0.5, ((i / w) | 0) + 0.5)) inside++;
    const fill = inside / qa, spill = 1 - inside / area;
    if (fill < 0.85 || spill > 0.06) continue;
    const score = fill * Math.sqrt(qa / total);
    if (!best || score > best.score) best = { quad, score, fill };
  }
  return best;
}

function inQuad(q, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const z = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (z === 0) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

function convexHull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function polySign(q) {
  let s = 0;
  for (let i = 0; i < q.length; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % q.length]; s += x1 * y2 - x2 * y1; }
  return Math.sign(s);
}
function polyArea(q) {
  let s = 0;
  for (let i = 0; i < q.length; i++) { const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % q.length]; s += x1 * y2 - x2 * y1; }
  return Math.abs(s) / 2;
}

/** The largest four-sided shape whose corners sit on the outline. */
function biggestQuad(hull) {
  const by = f => hull.reduce((b, p) => f(p) < f(b) ? p : b);
  let q = [by(p => p[0] + p[1]), by(p => p[1] - p[0]), by(p => -p[0] - p[1]), by(p => p[0] - p[1])];
  let area = polyArea(q);
  for (let iter = 0; iter < 6; iter++) {
    let changed = false;
    for (let j = 0; j < 4; j++) for (const p of hull) {
      const t = q.slice(); t[j] = p;
      const a = polyArea(t);
      if (a > area + 1e-6 && convex(t)) { q = t; area = a; changed = true; }
    }
    if (!changed) break;
  }
  return q;   // top-left, top-right, bottom-right, bottom-left
}

function convex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** Rules out shapes no page would make, even photographed at a steep angle. */
function reasonable(q) {
  if (!convex(q)) return false;
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]];
    const ang = Math.acos((v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2))) * 180 / Math.PI;
    if (ang < 45 || ang > 135) return false;
  }
  const sides = q.map((p, i) => Math.hypot(q[(i + 1) % 4][0] - p[0], q[(i + 1) % 4][1] - p[1]));
  return Math.min(...sides) > Math.max(...sides) * 0.15;
}

/** Moves each side onto the strongest nearby edge, then meets the sides at the corners. */
function refine({ g, w, h }, quad) {
  const at = (x, y) => {
    x = Math.min(w - 1.001, Math.max(0, x)); y = Math.min(h - 1.001, Math.max(0, y));
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy;
  };
  const R = Math.max(6, Math.round(Math.max(w, h) * 0.012));
  if (polySign(quad) < 0) quad = [quad[0], quad[3], quad[2], quad[1]];   // clockwise, so each side's normal points into the page
  const lines = [];
  for (let s = 0; s < 4; s++) {
    const A = quad[s], B = quad[(s + 1) % 4];
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const ux = (B[0] - A[0]) / len, uy = (B[1] - A[1]) / len, nx = -uy, ny = ux;
    const found = [];
    for (let k = 1; k < 40; k++) {
      const t = 0.08 + 0.84 * k / 40, px = A[0] + (B[0] - A[0]) * t, py = A[1] + (B[1] - A[1]) * t;
      let bestD = 0, bestG = 0;
      for (let d = -R; d <= R; d += 0.5) {
        // Paper side minus outside: only edges that get darker going outwards, nearer ones preferred.
        const gr = (at(px + (d + 1) * nx, py + (d + 1) * ny) - at(px + (d - 1) * nx, py + (d - 1) * ny)) * (1 - 0.5 * (d / R) ** 2);
        if (gr > bestG) { bestG = gr; bestD = d; }
      }
      if (bestG > 6) found.push([px + bestD * nx, py + bestD * ny]);
    }
    if (found.length < 24) return null;                      // most of the side must have a clear edge
    const keep = robust(found);
    if (keep.length < 24 || !straight(keep)) return null;    // and it must be straight: curves aren't page edges
    lines.push(fitLine(keep));
  }
  const out = [];
  for (let i = 0; i < 4; i++) {
    const p = meet(lines[(i + 3) % 4], lines[i]);
    if (!p || Math.hypot(p[0] - quad[i][0], p[1] - quad[i][1]) > R * 3) return null;   // refinement went astray   // refinement went astray: keep the rough corners
    out.push(p);
  }
  return reasonable(out) ? out : null;
}

function straight(pts) {
  const L = fitLine(pts);
  const res = pts.map(p => Math.abs((p[0] - L.x) * L.nx + (p[1] - L.y) * L.ny)).sort((a, b) => a - b);
  return res[res.length >> 1] < 1.2 && res[Math.floor(res.length * 0.9)] < 3;
}

/** Drops points far from the others' line (text or shadows near the edge). */
function robust(pts) {
  const L = fitLine(pts);
  const res = pts.map(p => Math.abs((p[0] - L.x) * L.nx + (p[1] - L.y) * L.ny));
  const med = res.slice().sort((a, b) => a - b)[res.length >> 1];
  const keep = pts.filter((p, i) => res[i] <= Math.max(1.5, med * 2.5));
  return keep.length >= 8 ? keep : pts;
}

/** Best straight line through points: a point on it and the direction across it. */
function fitLine(pts) {
  const n = pts.length, x = pts.reduce((s, p) => s + p[0], 0) / n, y = pts.reduce((s, p) => s + p[1], 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [px, py] of pts) { sxx += (px - x) ** 2; syy += (py - y) ** 2; sxy += (px - x) * (py - y); }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);   // direction along the line
  return { x, y, nx: -Math.sin(a), ny: Math.cos(a) };
}

function meet(L1, L2) {
  // Each line: nx*X + ny*Y = c
  const c1 = L1.nx * L1.x + L1.ny * L1.y, c2 = L2.nx * L2.x + L2.ny * L2.y;
  const det = L1.nx * L2.ny - L1.ny * L2.nx;
  if (Math.abs(det) < 1e-6) return null;
  return [(c1 * L2.ny - L1.ny * c2) / det, (L1.nx * c2 - c1 * L2.nx) / det];
}
