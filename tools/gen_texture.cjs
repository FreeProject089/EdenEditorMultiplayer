'use strict';
// Topographic contour textures for the ACETATE identity.
//
//   node tools/gen_texture.cjs
//
// Writes assets/texture/contours-table.svg (dark chart table) and
// contours-paper.svg (printed sheet). tools/gen_theme.cjs reads those files and
// emits them as --tex-table / --tex-paper (data URIs). Build time only.
//
// Method: a value-noise heightfield on a TORUS (the lattice is periodic, so the
// field at x = N equals the field at x = 0), marching squares at evenly spaced
// levels, segments chained into polylines, simplified, then smoothed with
// Chaikin. Every 5th level is a stronger "index contour", as on a military map. Colours and seed come from theme/tokens.json texture.contours.
// Deterministic: a fixed seed and an integer hash, no Math.random.
//
// Zero dependencies. The module exports the generator so tools/theme.test.mjs
// can check the torus property directly.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'assets', 'texture');

const N = 48;          // samples per tile edge; one cell = TILE / N px
const TILE = 576;      // viewBox edge in px
const LEVELS = 24;     // contour count; every 5th is an index contour
const LATTICE = [[3, 1], [6, 0.5], [12, 0.22]]; // [lattice period, amplitude]; each divides N

function hash(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) % 100000) / 100000;
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Periodic value noise: lattice coordinates wrap modulo `period`. */
function noise(x, y, period, seed) {
  const gx = (x / N) * period;
  const gy = (y / N) * period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = fade(gx - x0);
  const fy = fade(gy - y0);
  const w = (v) => ((v % period) + period) % period;
  const a = hash(w(x0), w(y0), seed);
  const b = hash(w(x0 + 1), w(y0), seed);
  const c = hash(w(x0), w(y0 + 1), seed);
  const d = hash(w(x0 + 1), w(y0 + 1), seed);
  const top = a + (b - a) * fx;
  const bot = c + (d - c) * fx;
  return top + (bot - top) * fy;
}

/** The heightfield at integer sample (i, j); wraps, so field(N, j) === field(0, j). */
function makeField(seed) {
  const grid = new Float64Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      let v = 0;
      let amp = 0;
      for (const [p, a] of LATTICE) { v += a * noise(i, j, p, seed); amp += a; }
      grid[j * N + i] = v / amp;
    }
  }
  const field = (i, j) => grid[(((j % N) + N) % N) * N + (((i % N) + N) % N)];
  field.min = Math.min(...grid);
  field.max = Math.max(...grid);
  return field;
}

/**
 * Marching squares over cells 0..N-1 (the right and bottom vertices wrap).
 * Edge keys are UNWRAPPED, so a contour crossing the seam becomes two chains
 * that end on the seam at the same coordinate instead of one chain leaving the tile.
 */
function contourSegments(field, level) {
  const segs = [];
  const lerp = (a, b) => (level - a) / (b - a);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const v = [field(i, j), field(i + 1, j), field(i + 1, j + 1), field(i, j + 1)];
      const code = (v[0] > level ? 1 : 0) | (v[1] > level ? 2 : 0) | (v[2] > level ? 4 : 0) | (v[3] > level ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const P = {
        t: [i + lerp(v[0], v[1]), j, 'h' + i + ',' + j],
        r: [i + 1, j + lerp(v[1], v[2]), 'v' + (i + 1) + ',' + j],
        b: [i + lerp(v[3], v[2]), j + 1, 'h' + i + ',' + (j + 1)],
        l: [i, j + lerp(v[0], v[3]), 'v' + i + ',' + j]
      };
      // Corner bits: 1 = top-left, 2 = top-right, 4 = bottom-right, 8 = bottom-left.
      const table = {
        1: [['l', 't']], 2: [['t', 'r']], 3: [['l', 'r']], 4: [['r', 'b']],
        6: [['t', 'b']], 7: [['l', 'b']], 8: [['l', 'b']], 9: [['t', 'b']],
        11: [['r', 'b']], 12: [['l', 'r']], 13: [['t', 'r']], 14: [['l', 't']]
      };
      let pairs = table[code];
      if (code === 5 || code === 10) {
        const centre = (v[0] + v[1] + v[2] + v[3]) / 4 > level;
        pairs = (code === 5) === centre ? [['l', 'b'], ['t', 'r']] : [['l', 't'], ['r', 'b']];
      }
      for (const [p, q] of pairs) segs.push([P[p], P[q]]);
    }
  }
  return segs;
}

/** Join segments that share an edge key into polylines. */
function chain(segs) {
  const at = new Map();
  segs.forEach((s, k) => {
    for (const e of s) {
      if (!at.has(e[2])) at.set(e[2], []);
      at.get(e[2]).push(k);
    }
  });
  const used = new Array(segs.length).fill(false);
  const lines = [];
  const walk = (line, key) => {
    for (;;) {
      const k = (at.get(key) || []).find((n) => !used[n]);
      if (k === undefined) return;
      used[k] = true;
      const s = segs[k];
      const nxt = s[0][2] === key ? s[1] : s[0];
      line.push(nxt);
      key = nxt[2];
    }
  };
  for (let k = 0; k < segs.length; k++) {
    if (used[k]) continue;
    used[k] = true;
    const line = [segs[k][0], segs[k][1]];
    walk(line, segs[k][1][2]);
    line.reverse();
    walk(line, segs[k][0][2]);
    lines.push(line);
  }
  return lines;
}

/** Ramer-Douglas-Peucker: drop the points within eps (in cells) of the chord. Keeps the file small. */
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  let dmax = 0;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * (pts[i][0] - a[0]) - dx * (pts[i][1] - a[1])) / len;
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax <= eps) return [a, b];
  return simplify(pts.slice(0, idx + 1), eps).slice(0, -1).concat(simplify(pts.slice(idx), eps));
}

/** Chaikin corner cutting; open ends stay fixed so seam endpoints keep matching. */
function chaikin(pts, closed, rounds) {
  let cur = pts;
  for (let r = 0; r < rounds; r++) {
    const out = closed ? [] : [cur[0]];
    const n = closed ? cur.length : cur.length - 1;
    for (let i = 0; i < n; i++) {
      const p = cur[i];
      const q = cur[(i + 1) % cur.length];
      out.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]]);
      out.push([0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    if (!closed) out.push(cur[cur.length - 1]);
    cur = out;
  }
  return cur;
}

function buildPaths(seed) {
  const field = makeField(seed);
  const scale = TILE / N;
  const minor = [];
  const major = [];
    for (let L = 1; L <= LEVELS; L++) {
    const level = field.min + ((field.max - field.min) * L) / (LEVELS + 1);
    const target = L % 5 === 0 ? major : minor;
    for (const line of chain(contourSegments(field, level))) {
      if (line.length < 4) continue;
      const closed = line[0][2] === line[line.length - 1][2];
      let pts = (closed ? line.slice(0, -1) : line).map((p) => [p[0], p[1]]);
      pts = simplify(pts, 0.2);
      if (pts.length < 3 && closed) continue;
      pts = chaikin(pts, closed, 1);
      // Relative lineto with a running rounded position: short numbers, no drift.
      const q = (n) => Math.round(n * scale * 10);
      const s = (n) => { const t = String(n / 10); return t.replace(/^(-?)0./, '$1.'); };
      let px = q(pts[0][0]);
      let py = q(pts[0][1]);
      let d = 'M' + s(px) + ' ' + s(py) + 'l';
      for (let i = 1; i < pts.length; i++) {
        const x = q(pts[i][0]);
        const y = q(pts[i][1]);
        d += (i > 1 ? ' ' : '') + s(x - px) + (y - py < 0 ? '' : ' ') + s(y - py);
        px = x;
        py = y;
      }
      target.push(d + (closed ? 'Z' : ''));
    }
  }
  return { minor: minor.join(''), major: major.join('') };
}

function svg(paths, c) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}">`,
    `<rect width="${TILE}" height="${TILE}" fill="${c.bg}"/>`,
    '<g fill="none" stroke-linecap="round" stroke-linejoin="round">',
    `<path stroke="${c.minor}" stroke-width="1" d="${paths.minor}"/>`,
    `<path stroke="${c.major}" stroke-width="1.5" d="${paths.major}"/>`,
    '</g></svg>',
    ''
  ].join('\n');
}

function generate() {
  const tokens = JSON.parse(fs.readFileSync(path.join(ROOT, 'theme', 'tokens.json'), 'utf8'));
  const cfg = tokens.texture.contours;
  const paths = buildPaths(cfg.seed);
  return { table: svg(paths, cfg.table), paper: svg(paths, cfg.paper) };
}

module.exports = { N, TILE, LEVELS, makeField, contourSegments, generate };

if (require.main === module) {
  const out = generate();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [k, v] of Object.entries(out)) {
    const file = path.join(OUT_DIR, `contours-${k}.svg`);
    fs.writeFileSync(file, v, 'utf8');
    console.log(`gen_texture: ${path.relative(ROOT, file)} ${v.length} bytes`);
  }
}
