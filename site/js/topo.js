/* EEM site - hero topographic relief.
 * A living contour map. The relief morphs (hills rise, valleys merge) instead of sliding.
 *
 * Why it is cheap: noise is NOT evaluated per frame. On resize we bake a base relief plus
 * three pairs of independent noise layers; each frame the height is
 *     base + sum_k ( A_k * cos(w_k t) + B_k * sin(w_k t) )
 * which is a smooth, never-repeating-looking morph for a few multiply-adds per cell.
 * Contours: marching squares, all minor levels in ONE path and all index levels in ONE path
 * (2 strokes per frame). The edge/headline fade is pre-rendered once and composited.
 * Runs on requestAnimationFrame (vsync), paused off-screen and in hidden tabs. */
(function () {
  'use strict';
  var host = document.getElementById('topo');
  if (!host) return;
  window.EEM_TOPO_EXTERNAL = true;
  host.setAttribute('data-ext', '1');

  var cv = document.createElement('canvas');
  cv.className = host.className;
  cv.setAttribute('aria-hidden', 'true');
  host.parentNode.insertBefore(cv, host.nextSibling);
  host.style.display = 'none';
  var cx = cv.getContext('2d', { alpha: true });

  var RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var RATE = RM ? 0.35 : 1;               // time multiplier
  var LEVELS = 16;
  var accent = (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim() || '#a7c13a';

  /* ---- value noise (2D, used only when baking) ---- */
  var P = new Uint8Array(512);
  (function () { var p = [], i, j, t, s = 1337; for (i = 0; i < 256; i++) p[i] = i;
    for (i = 255; i > 0; i--) { s = (s * 16807) % 2147483647; j = s % (i + 1); t = p[i]; p[i] = p[j]; p[j] = t; }
    for (i = 0; i < 512; i++) P[i] = p[i & 255]; })();
  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function hh(x, y) { return P[P[x & 255] + (y & 255)] / 255; }
  function n2(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y), u = fade(x - xi), v = fade(y - yi);
    var a = hh(xi, yi), b = hh(xi + 1, yi), c = hh(xi, yi + 1), d = hh(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, o) { return n2(x + o, y - o) * 0.7 + n2(x * 1.9 + o * 2, y * 1.9) * 0.24 + n2(x * 3.7, y * 3.7 + o) * 0.06; }

  /* ---- baked layers ---- */
  var W = 0, H = 0, CELL = 10, cols = 0, rows = 0, N = 0;
  var base, A = [], B = [], field, mask;
  var WK = [0.11, 0.07, 0.045];           // rad/s of each morph pair
  var AMP = [0.13, 0.09, 0.06];
  function bake() {
    var r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    CELL = W < 700 ? 14 : 11;
    cols = Math.ceil(W / CELL) + 1; rows = Math.ceil(H / CELL) + 1; N = cols * rows;
    base = new Float32Array(N); field = new Float32Array(N); A = []; B = [];
    var sc = 1 / 300, k, i, j, o;
    for (k = 0; k < 3; k++) { A.push(new Float32Array(N)); B.push(new Float32Array(N)); }
    for (j = 0; j < rows; j++) for (i = 0; i < cols; i++) {
      o = j * cols + i; var x = i * CELL * sc, y = j * CELL * sc;
      base[o] = fbm(x, y, 3.1);
      for (k = 0; k < 3; k++) {
        var f = 1 + k * 0.6;               // finer layers morph faster-looking detail
        A[k][o] = fbm(x * f, y * f, 11 + k * 17) - 0.5;
        B[k][o] = fbm(x * f, y * f, 47 + k * 23) - 0.5;
      }
    }
    // Pre-rendered fade mask (edges + soft pocket behind the headline).
    mask = document.createElement('canvas'); mask.width = cv.width; mask.height = cv.height;
    var m = mask.getContext('2d'); m.setTransform(dpr, 0, 0, dpr, 0, 0);
    var g = m.createRadialGradient(W * 0.3, H * 0.48, 0, W * 0.3, H * 0.48, Math.max(W, H) * 0.42);
    g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    m.fillStyle = g; m.fillRect(0, 0, W, H);
    var e = m.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.8);
    e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(0,0,0,0.6)');
    m.fillStyle = e; m.fillRect(0, 0, W, H);
  }

  function compose(t) {
    var c0 = Math.cos(WK[0] * t) * AMP[0], s0 = Math.sin(WK[0] * t) * AMP[0];
    var c1 = Math.cos(WK[1] * t + 1.3) * AMP[1], s1 = Math.sin(WK[1] * t + 1.3) * AMP[1];
    var c2 = Math.cos(WK[2] * t + 2.7) * AMP[2], s2 = Math.sin(WK[2] * t + 2.7) * AMP[2];
    var a0 = A[0], b0 = B[0], a1 = A[1], b1 = B[1], a2 = A[2], b2 = B[2];
    for (var o = 0; o < N; o++) {
      field[o] = base[o] + a0[o] * c0 + b0[o] * s0 + a1[o] * c1 + b1[o] * s1 + a2[o] * c2 + b2[o] * s2;
    }
  }

  /* ---- marching squares into two paths ---- */
  function trace(l, path) {
    var C = CELL, f = field;
    for (var j = 0; j < rows - 1; j++) {
      var y = j * C, row = j * cols;
      for (var i = 0; i < cols - 1; i++) {
        var o = row + i, a = f[o], b = f[o + 1], c = f[o + cols + 1], d = f[o + cols];
        var idx = (a > l ? 8 : 0) | (b > l ? 4 : 0) | (c > l ? 2 : 0) | (d > l ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        var x = i * C;
        var tx = x + C * (l - a) / (b - a), ry = y + C * (l - b) / (c - b);
        var bx = x + C * (l - d) / (c - d), ly = y + C * (l - a) / (d - a);
        switch (idx) {
          case 1: case 14: path.moveTo(x, ly); path.lineTo(bx, y + C); break;
          case 2: case 13: path.moveTo(bx, y + C); path.lineTo(x + C, ry); break;
          case 3: case 12: path.moveTo(x, ly); path.lineTo(x + C, ry); break;
          case 4: case 11: path.moveTo(tx, y); path.lineTo(x + C, ry); break;
          case 6: case 9: path.moveTo(tx, y); path.lineTo(bx, y + C); break;
          case 7: case 8: path.moveTo(x, ly); path.lineTo(tx, y); break;
          case 5: path.moveTo(x, ly); path.lineTo(tx, y); path.moveTo(bx, y + C); path.lineTo(x + C, ry); break;
          case 10: path.moveTo(tx, y); path.lineTo(x + C, ry); path.moveTo(x, ly); path.lineTo(bx, y + C); break;
        }
      }
    }
  }

  function draw(t) {
    compose(t);
    var minor = new Path2D(), major = new Path2D(), lo = 0.2, hi = 0.8;
    for (var k = 1; k < LEVELS; k++) trace(lo + (hi - lo) * k / LEVELS, k % 5 === 0 ? major : minor);
    cx.clearRect(0, 0, W, H);
    cx.strokeStyle = accent; cx.lineCap = 'round'; cx.lineJoin = 'round';
    cx.globalAlpha = 0.34; cx.lineWidth = 1; cx.stroke(minor);
    cx.globalAlpha = 0.7; cx.lineWidth = 1.6; cx.stroke(major);
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'destination-out';
    cx.setTransform(1, 0, 0, 1, 0, 0); cx.drawImage(mask, 0, 0);
    var dpr = cv.width / W; cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cx.globalCompositeOperation = 'source-over';
  }

  /* ---- loop ---- */
  var visible = true, raf = 0, start = performance.now();
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    draw((now - start) / 1000 * RATE);
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame); }

  // Scroll parallax via a GPU transform, not a re-sample.
  var ticking = false;
  window.addEventListener('scroll', function () {
    if (ticking || RM) return; ticking = true;
    requestAnimationFrame(function () { cv.style.transform = 'translate3d(0,' + (window.scrollY * 0.15).toFixed(1) + 'px,0)'; ticking = false; });
  }, { passive: true });

  var rt = 0;
  window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { bake(); draw((performance.now() - start) / 1000 * RATE); }, 150); });
  document.addEventListener('visibilitychange', kick);
  if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { visible = es[0].isIntersecting; kick(); }).observe(cv);

  bake(); draw(0); kick();
})();
