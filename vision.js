// Bildverarbeitung ohne externe Bibliotheken: Dokumentenerkennung, Perspektivkorrektur, Filter.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function gray(d, n) {
  const g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return g;
}

// Separierbarer Box-Blur (zweimal angewendet ≈ Gauß)
function blur(a, w, h, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), d = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w; let s = 0;
    for (let x = -r; x <= r; x++) s += a[row + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) { t[row + x] = s / d; s += a[row + Math.min(w - 1, x + r + 1)] - a[row + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) { o[y * w + x] = s / d; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; }
  }
  return o;
}

function otsu(v, lo, hi) {
  const B = 256, hist = new Float64Array(B), k = (B - 1) / (hi - lo || 1);
  for (let i = 0; i < v.length; i++) hist[clamp(((v[i] - lo) * k) | 0, 0, B - 1)]++;
  let sum = 0; for (let i = 0; i < B; i++) sum += i * hist[i];
  let sB = 0, wB = 0, best = 0, t = 0;
  for (let i = 0; i < B; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = v.length - wB; if (!wF) break;
    sB += i * hist[i];
    const b = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
    if (b > best) { best = b; t = i; }
  }
  return lo + t / k;
}

function dilate(e, w) {
  const o = new Uint8Array(e.length), n = e.length;
  for (let p = 0; p < n; p++) if (e[p]) {
    o[p] = 1; const x = p % w;
    if (x > 0) o[p - 1] = 1; if (x < w - 1) o[p + 1] = 1;
    if (p >= w) o[p - w] = 1; if (p < n - w) o[p + w] = 1;
  }
  return o;
}

// Größte zusammenhängende Fläche (4er-Nachbarschaft)
function largest(m, w) {
  const n = m.length, lab = new Int32Array(n), st = new Int32Array(n);
  let id = 0, best = 0, bid = 0;
  for (let s = 0; s < n; s++) {
    if (!m[s] || lab[s]) continue;
    id++; let sp = 0, c = 0; st[sp++] = s; lab[s] = id;
    while (sp) {
      const p = st[--sp], x = p % w; c++;
      if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = id; st[sp++] = p - 1; }
      if (x < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = id; st[sp++] = p + 1; }
      if (p >= w && m[p - w] && !lab[p - w]) { lab[p - w] = id; st[sp++] = p - w; }
      if (p < n - w && m[p + w] && !lab[p + w]) { lab[p + w] = id; st[sp++] = p + w; }
    }
    if (c > best) { best = c; bid = id; }
  }
  return { lab, id: bid, size: best };
}

// Ecken als Extrempunkte von x+y bzw. x−y: oben links, oben rechts, unten rechts, unten links
function cornersOf(lab, id, w) {
  let a = [1e9], b = [-1e9], c = [-1e9], d = [1e9];
  for (let p = 0; p < lab.length; p++) {
    if (lab[p] !== id) continue;
    const x = p % w, y = (p / w) | 0, s = x + y, t = x - y;
    if (s < a[0]) a = [s, x, y]; if (s > c[0]) c = [s, x, y];
    if (t > b[0]) b = [t, x, y]; if (t < d[0]) d = [t, x, y];
  }
  return [a, b, c, d].map(v => [v[1] + 0.5, v[2] + 0.5]);
}

export function area(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) { const [a, b] = q[i], [c, d] = q[(i + 1) % 4]; s += a * d - b * c; }
  return Math.abs(s / 2);
}

export function isConvex(q) {
  let sg = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (!z) return false;
    if (sg && Math.sign(z) !== sg) return false;
    sg = Math.sign(z);
  }
  return true;
}

/**
 * Sucht ein Dokument in einem (verkleinerten) RGBA-Bild.
 * Kandidaten: (1) von Kanten umschlossene Fläche, (2) größte helle Fläche (Papier).
 * Bewertung nach Größe und Rechteckigkeit. Rückgabe: 4 Ecken [oben links, oben rechts, unten rechts, unten links] oder null.
 */
export function detectQuad(d, w, h) {
  const n = w * h, g = blur(blur(gray(d, n), w, h, 2), w, h, 2);
  const m = new Float32Array(n); let mx = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
    const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
    const v = Math.hypot(gx, gy); m[i] = v; if (v > mx) mx = v;
  }
  const cands = [];
  if (mx > 0) {
    const th = Math.max(otsu(m, 0, mx), mx * 0.06);
    let e = new Uint8Array(n); for (let i = 0; i < n; i++) e[i] = m[i] > th ? 1 : 0;
    e = dilate(dilate(e, w), w);
    // Vom Bildrand aus fluten: alles, was ohne Kante erreichbar ist, liegt außerhalb des Dokuments
    const out = new Uint8Array(n), st = new Int32Array(n); let sp = 0;
    const seed = p => { if (!e[p] && !out[p]) { out[p] = 1; st[sp++] = p; } };
    for (let x = 0; x < w; x++) { seed(x); seed(n - w + x); }
    for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
    while (sp) { const p = st[--sp], x = p % w; if (x > 0) seed(p - 1); if (x < w - 1) seed(p + 1); if (p >= w) seed(p - w); if (p < n - w) seed(p + w); }
    const inner = new Uint8Array(n); for (let i = 0; i < n; i++) inner[i] = out[i] ^ 1;
    cands.push(inner);
  }
  const t = otsu(g, 0, 255), bright = new Uint8Array(n);
  for (let i = 0; i < n; i++) bright[i] = g[i] > t ? 1 : 0;
  cands.push(bright);

  let best = null, bs = 0;
  for (const mk of cands) {
    const { lab, id, size } = largest(mk, w);
    if (size < n * 0.1 || size > n * 0.97) continue;
    const q = cornersOf(lab, id, w), a = area(q);
    if (!isConvex(q) || a < n * 0.1) continue;
    const fill = Math.min(size / a, a / size), sc = a * fill * fill;
    if (fill > 0.8 && sc > bs) { bs = sc; best = q; }
  }
  if (!best) return null;
  // Kanten wurden für die Erkennung verbreitert – Ecken leicht zur Mitte ziehen, damit kein Hintergrund bleibt
  const cx = best.reduce((a, p) => a + p[0], 0) / 4, cy = best.reduce((a, p) => a + p[1], 0) / 4;
  return best.map(([x, y]) => { const L = Math.hypot(x - cx, y - cy) || 1, k = Math.min(3, L * 0.05) / L; return [x - (x - cx) * k, y - (y - cy) * k]; });
}

// Homographie (8 Unbekannte, Gauß-Elimination), bildet s[i] auf d[i] ab
export function homography(s, d) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = s[i], [u, v] = d[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}

export function outSize(q, max) {
  const D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const W = Math.max(D(q[0], q[1]), D(q[3], q[2])), H = Math.max(D(q[0], q[3]), D(q[1], q[2]));
  const s = Math.min(1, max / Math.max(W, H));
  return [Math.max(1, Math.round(W * s)), Math.max(1, Math.round(H * s))];
}

// Perspektivkorrektur mit bilinearer Interpolation
export function warp(src, sw, sh, q, W, H) {
  const out = new Uint8ClampedArray(W * H * 4), h = homography([[0, 0], [W, 0], [W, H], [0, H]], q);
  const mx = Math.max(0, sw - 1.001), my = Math.max(0, sh - 1.001), row = sw * 4;
  for (let y = 0; y < H; y++) {
    const Y = y + 0.5;
    for (let x = 0; x < W; x++) {
      const X = x + 0.5, z = h[6] * X + h[7] * Y + 1;
      const u = clamp((h[0] * X + h[1] * Y + h[2]) / z - 0.5, 0, mx), v = clamp((h[3] * X + h[4] * Y + h[5]) / z - 0.5, 0, my);
      const x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, i = (y0 * sw + x0) * 4;
      const j = i + (y0 < sh - 1 ? row : 0), k = x0 < sw - 1 ? 4 : 0, o = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = src[i + c] + (src[i + k + c] - src[i + c]) * fx, b = src[j + c] + (src[j + k + c] - src[j + c]) * fx;
        out[o + c] = a + (b - a) * fy;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Filter: color (Original), auto (Kontrast), gray (Graustufen), bw (Schwarz-Weiß) */
export function applyFilter(d, w, h, mode) {
  if (mode === 'color') return d;
  const n = w * h, g = gray(d, n);
  if (mode === 'bw') {
    // Adaptiver Schwellwert (Bradley) per Integralbild – robust gegen ungleichmäßige Beleuchtung
    const r = Math.max(7, Math.round(Math.max(w, h) / 40)), W1 = w + 1, I = new Float64Array(W1 * (h + 1));
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += g[y * w + x]; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + s; } }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        const s = I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
        const v = g[y * w + x] < (s / ((x1 - x0) * (y1 - y0))) * 0.85 ? 0 : 255, o = (y * w + x) * 4;
        d[o] = d[o + 1] = d[o + 2] = v;
      }
    }
    return d;
  }
  // Helligkeit auf das 1 %–99 %-Perzentil strecken
  const hist = new Uint32Array(256); for (let i = 0; i < n; i++) hist[g[i] | 0]++;
  let lo = 0, hi = 255, acc = 0;
  while (lo < 254 && (acc += hist[lo]) < n * 0.01) lo++;
  acc = 0; while (hi > lo + 1 && (acc += hist[hi]) < n * 0.01) hi--;
  const k = 255 / Math.max(1, hi - lo);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    if (mode === 'gray') d[o] = d[o + 1] = d[o + 2] = (g[i] - lo) * k;
    else for (let c = 0; c < 3; c++) d[o + c] = (d[o + c] - lo) * k;
  }
  return d;
}
