/* EEM site - hero topographic relief.
 * A living contour map: a 3D noise field (x, y, time) is sampled on a coarse grid and
 * traced with marching squares, so the relief itself morphs (hills rise, valleys merge)
 * instead of the lines sliding sideways. Every 5th level is an index contour, as on a
 * real topographic map. Lines fade toward the edges and behind the headline.
 * Zero dependencies, ~30 fps cap, paused when off-screen or the tab is hidden. */
(function () {
  'use strict';
  var host = document.getElementById('topo');
  if (!host) return;
  window.EEM_TOPO_EXTERNAL = true;

  // Own canvas so this never fights the older drawing code on #topo.
  var cv = document.createElement('canvas');
  cv.className = host.className;
  cv.setAttribute('aria-hidden', 'true');
  host.parentNode.insertBefore(cv, host.nextSibling);
  host.style.display = 'none';
  var cx = cv.getContext('2d');

  var RM = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var SPEED = RM ? 0.012 : 0.035;          // field units per second (time axis)
  var LEVELS = 16;                         // contour levels across the field range
  var accent = (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim() || '#a7c13a';

  /* ---- 3D value noise with quintic fade, plus fbm ---- */
  var P = new Uint8Array(512);
  (function () { var p = [], i, j, t; for (i = 0; i < 256; i++) p[i] = i;
    var s = 1337; for (i = 255; i > 0; i--) { s = (s * 16807) % 2147483647; j = s % (i + 1); t = p[i]; p[i] = p[j]; p[j] = t; }
    for (i = 0; i < 512; i++) P[i] = p[i & 255]; })();
  function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function h3(x, y, z) { return P[P[P[x & 255] + (y & 255)] + (z & 255)] / 255; }
  function noise3(x, y, z) {
    var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    var xf = x - xi, yf = y - yi, zf = z - zi, u = fade(xf), v = fade(yf), w = fade(zf);
    var a = h3(xi, yi, zi), b = h3(xi + 1, yi, zi), c = h3(xi, yi + 1, zi), d = h3(xi + 1, yi + 1, zi);
    var e = h3(xi, yi, zi + 1), f = h3(xi + 1, yi, zi + 1), g = h3(xi, yi + 1, zi + 1), k = h3(xi + 1, yi + 1, zi + 1);
    var x1 = a + (b - a) * u, x2 = c + (d - c) * u, x3 = e + (f - e) * u, x4 = g + (k - g) * u;
    var y1 = x1 + (x2 - x1) * v, y2 = x3 + (x4 - x3) * v;
    return y1 + (y2 - y1) * w;
  }
  function fbm(x, y, z) {
    return noise3(x, y, z) * 0.68 + noise3(x * 1.9, y * 1.9, z * 1.25 + 7) * 0.25 + noise3(x * 3.7, y * 3.7, z * 1.5 + 13) * 0.07;
  }

  /* ---- grid ---- */
  var W = 0, H = 0, dpr = 1, CELL = 10, cols = 0, rows = 0, field = null;
  function size() {
    var r = cv.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    CELL = W < 700 ? 14 : 10;
    cols = Math.ceil(W / CELL) + 1; rows = Math.ceil(H / CELL) + 1;
    field = new Float32Array(cols * rows);
  }

  var scrollY = 0;
  function sample(t) {
    var sc = 1 / 300, py = scrollY * 0.15;  // feature size ~170 px; subtle scroll parallax
    for (var j = 0; j < rows; j++) {
      var y = (j * CELL + py) * sc;
      for (var i = 0; i < cols; i++) field[j * cols + i] = fbm(i * CELL * sc, y, t);
    }
  }

  /* ---- marching squares, one Path2D per level ---- */
  function lerp(a, b, l) { var d = b - a; return d === 0 ? 0.5 : (l - a) / d; }
  function trace(l, path) {
    for (var j = 0; j < rows - 1; j++) {
      for (var i = 0; i < cols - 1; i++) {
        var o = j * cols + i;
        var a = field[o], b = field[o + 1], c = field[o + cols + 1], d = field[o + cols];
        var idx = (a > l ? 8 : 0) | (b > l ? 4 : 0) | (c > l ? 2 : 0) | (d > l ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        var x = i * CELL, y = j * CELL;
        var top = [x + CELL * lerp(a, b, l), y], right = [x + CELL, y + CELL * lerp(b, c, l)];
        var bot = [x + CELL * lerp(d, c, l), y + CELL], left = [x, y + CELL * lerp(a, d, l)];
        var s = null;
        switch (idx) {
          case 1: case 14: s = [left, bot]; break;
          case 2: case 13: s = [bot, right]; break;
          case 3: case 12: s = [left, right]; break;
          case 4: case 11: s = [top, right]; break;
          case 6: case 9: s = [top, bot]; break;
          case 7: case 8: s = [left, top]; break;
          case 5: path.moveTo(left[0], left[1]); path.lineTo(top[0], top[1]); s = [bot, right]; break;
          case 10: path.moveTo(top[0], top[1]); path.lineTo(right[0], right[1]); s = [left, bot]; break;
        }
        if (s) { path.moveTo(s[0][0], s[0][1]); path.lineTo(s[1][0], s[1][1]); }
      }
    }
  }

  function draw(t) {
    sample(t);
    cx.clearRect(0, 0, W, H);
    cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = accent;
    var lo = 0.22, hi = 0.78;
    for (var k = 1; k < LEVELS; k++) {
      var l = lo + (hi - lo) * k / LEVELS, p = new Path2D();
      trace(l, p);
      var index = k % 5 === 0;
      cx.globalAlpha = index ? 0.7 : 0.34;
      cx.lineWidth = index ? 1.6 : 1;
      cx.stroke(p);
    }
    // Fade: edges and a soft pocket behind the headline (left-centre), so text stays crisp.
    cx.globalAlpha = 1;
    cx.globalCompositeOperation = 'destination-out';
    var g = cx.createRadialGradient(W * 0.3, H * 0.48, 0, W * 0.3, H * 0.48, Math.max(W, H) * 0.42);
    g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = g; cx.fillRect(0, 0, W, H);
    var e = cx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.8);
    e.addColorStop(0, 'rgba(0,0,0,0)'); e.addColorStop(1, 'rgba(0,0,0,0.6)');
    cx.fillStyle = e; cx.fillRect(0, 0, W, H);
    cx.globalCompositeOperation = 'source-over';
  }

  /* ---- loop: ~30 fps, paused when hidden or off-screen ---- */
  var visible = true, last = 0, t0 = performance.now(), raf = 0;
  function frame(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    if (now - last >= 33) { last = now; draw((now - t0) / 1000 * SPEED); }
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame); }

  size(); draw(0);
  window.addEventListener('resize', function () { size(); draw((performance.now() - t0) / 1000 * SPEED); });
  window.addEventListener('scroll', function () { scrollY = window.scrollY || 0; }, { passive: true });
  document.addEventListener('visibilitychange', kick);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (es) { visible = es[0].isIntersecting; kick(); }).observe(cv);
  }
  kick();
})();
