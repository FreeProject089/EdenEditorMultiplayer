'use strict';
// Static previews of the in-game UI, drawn FROM the layout data of tools/gen_dock.cjs (the same
// tables that write config.cpp and fn_dockGeom.sqf), so a preview cannot drift from the build.
//
//   node tools/dock_preview.cjs            HTML + PNG (headless Edge) in build/dock-preview/
//   node tools/dock_preview.cjs --html     HTML only
//
// What it shows: the dock (not connected, in a session, folded) in English and French at
// 1920x1080 and 3440x1440, the EEM buttons on Arma's main menu, and the credits page.
// What it assumes (an estimate, not the engine): one Eden grid unit is screen height / 240 pixels
// (about 6 px at 1440p, measured on a 3440x1440 screenshot where Eden's 60-unit right panel is
// ~361 px wide); fonts are a condensed sans at sizeEx x unit; Eden's own controls are drawn at the
// positions of the 3den.pbo config (toolbar 5 + 7, side panels 60 wide, status bar 4 high).
// The run-time placement maths are the JS twins of fn_dockEdge and fn_dockFlow; the autotest
// (AT153, AT157) checks the SQF ones in the game.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const G = require('./gen_dock.cjs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'build', 'dock-preview');
const S = G.SRC;
const LOGO = 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'tools', 'mod', 'logo_small.png')).toString('base64');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tr = (lang, key, ...a) => {
  let t = S[lang][key];
  if (typeof t !== 'string') t = S.en[key];
  if (typeof t !== 'string') throw new Error('dock_preview: no text for ' + key);
  a.forEach((v, i) => { t = t.split('%' + (i + 1)).join(String(v)); });
  return t;
};
const rgbCss = (hex, a) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return `rgba(${v.join(',')},${a === undefined ? 1 : a})`; };

// ---------------------------------------------------------------- JS twins of the run-time SQF
/** fn_dockEdge: [x, y, w, h] in the same unit as the inputs. */
function dockEdge(side, fold, sa, tb, pl, tl, pr, trr, sb, play) {
  let top = sa[1] + 12, bot = sa[1] + sa[3] - 4;
  if (tb) top = tb[1] + tb[3];
  if (sb) bot = sb[1];
  const inside = (r) => r[0] < sa[0] + sa[2] && r[0] + r[2] > sa[0];
  let l = sa[0];
  for (const r of [pl, tl]) if (r && inside(r)) l = Math.max(l, r[0] + r[2]);
  let rr = sa[0] + sa[2];
  for (const r of [pr, trr]) if (r && inside(r)) rr = Math.min(rr, r[0]);
  let w = G.W, h = Math.max(bot - top, 40);
  if (fold) { w = G.RAIL_W; h = G.RAIL_H; }
  const x = side === 'right' ? rr - w : l;
  if (play && x < play[0] + play[2] && play[0] < x + w && top + h > play[1]) h = Math.max(play[1] - top, 18);
  return [x, top, w, h];
}
const DF = require('./lib/dock_flow.cjs');
const visOk = DF.visOk;
/** fn_dockFlow (tools/lib/dock_flow.cjs, shared with the overlap check of tools/dock_geometry.cjs). */
const dockFlow = (page, gh, flags, textOf, open) => DF.flow(page, gh, flags, textOf, open, G);

// ---------------------------------------------------------------- states
function stateOf(name, lang) {
  const nl = '\n';
  const base = { flags: {}, text: {}, word: '', led: 'off', count: '', note: '' };
  if (name === 'offline') {
    base.flags = { inS: false, on: false, adv: false, guide: true, info: false };
    base.word = tr(lang, 'dock.word.offline');
    base.text[314010] = tr(lang, 'dock.st.offline');
    base.text[314021] = tr(lang, 'dock.next.offline');
    base.text[314017] = tr(lang, 'dock.howto', nl);
    base.text[314031] = tr(lang, 'dock.adv.closed');
    // Hosting block: LAN mode, server stopped.
    base.flags.hx = true;
    base.text[314062] = tr(lang, 'dock.hs.mode.lan');
    base.text[314061] = [tr(lang, 'dock.hs.srv.stopped'), tr(lang, 'dock.hs.addrs.none')].join(nl);
    base.text[314064] = tr(lang, 'dock.hs.btn.srvStart');
    base.note = '';
  } else if (name === 'settings') {
    return Object.assign(stateOf('offline', lang), { tab: 4 });
  } else if (name === 'member') {
    base.flags = { inS: true, on: true, info: true, guide: false, hx: true };
    base.word = tr(lang, 'dock.word.session');
    base.led = 'session';
    base.count = '3';
    base.inS = true;
    base.text[314010] = tr(lang, 'dock.st.session', 'Alice - Altis', tr(lang, 'dock.role.member'), 3, tr(lang, 'dock.sync.ok'));
    base.text[314021] = tr(lang, 'dock.next.sessionMember');
    base.text[313880] = [tr(lang, 'dock.share.title'), tr(lang, 'dock.share.session', 'sess_k7q2'), tr(lang, 'dock.share.addr', 'ws://192.168.1.20:8091'), tr(lang, 'dock.share.member')].join(nl);
    base.text[314015] = tr(lang, 'dock.share.friendShort', 'Altis');
    base.text[314037] = tr(lang, 'dock.sync.line', tr(lang, 'dock.sync.ok'), 4);
    base.text[314062] = tr(lang, 'dock.hs.mode.shared');
    base.text[314061] = tr(lang, 'dock.hs.shared.line', 'ws://192.168.1.20:8091');
    base.flags.hmShared = true;
    base.note = '';
  } else {
    base.flags = { inS: true, on: true, info: true, guide: false };
    base.inS = true;
    base.host = true;
    base.word = tr(lang, 'dock.word.session');
    base.led = 'session';
    base.count = '3'; // the header shows the number only (fn_dockRefresh)
    base.text[314010] = tr(lang, 'dock.st.session', 'Alice - Altis', tr(lang, 'dock.role.host'), 3, tr(lang, 'dock.sync.ok'));
    base.text[314021] = tr(lang, 'dock.next.sessionHost');
    base.text[313880] = [tr(lang, 'dock.share.title'), tr(lang, 'dock.share.code', 'K7Q2-9F'), tr(lang, 'dock.share.addr', 'ws://192.168.1.20:8091'), tr(lang, 'dock.share.outside', 8091)].join(nl);
    base.text[314015] = tr(lang, 'dock.share.friendShort', 'Altis');
    base.text[314037] = tr(lang, 'dock.sync.line', tr(lang, 'dock.sync.ok'), 4);
    // Hosting block: tunnel mode, server and tunnel up.
    Object.assign(base.flags, { hx: true, hmTunnel: true });
    base.text[314062] = tr(lang, 'dock.hs.mode.tunnel');
    base.text[314061] = [tr(lang, 'dock.hs.srv.running', 8091), tr(lang, 'dock.hs.tun.up'), tr(lang, 'dock.hs.addrs', 'wss://alice.trycloudflare.com  ws://192.168.1.20:8091')].join(nl);
    base.text[314064] = tr(lang, 'dock.hs.btn.srvStop');
    base.text[314065] = tr(lang, 'dock.hs.btn.tunStop');
    base.note = tr(lang, 'dock.host.done');
  }
  base.open = DF.openSections(base);
  return base;
}

// ---------------------------------------------------------------- drawing
const FONT = "'Roboto Condensed','Arial Narrow','Segoe UI',sans-serif";
/** Colours of a node by its kind (the twin of styleLines in gen_dock.cjs). */
function look(node) {
  const P = G.P;
  if (node.base === 'ctrlButton' || node.base === 'ctrlButtonToolbar') {
    const k = node.kind || 'sec';
    return {
      sec: { bg: P.bg3, fg: P.fg0 }, pri: { bg: P.signal, fg: P.ink }, danger: { bg: P.bg3, fg: P.err },
      ghost: { bg: 'transparent', fg: P.fg1 }, tab: { bg: 'transparent', fg: P.fg2 }, sect: { bg: 'transparent', fg: P.fg2 }
    }[k];
  }
  if (node.base === 'ctrlListbox') return { bg: rgbCss(P.bg0, 0.9), fg: P.fg1 };
  if (node.base === 'ctrlEdit') return { bg: rgbCss(P.bg0, 0.95), fg: P.fg0 };
  if (node.base === 'ctrlStaticBackground') return { bg: P[node.tint || 'bg1'], fg: P.fg1 };
  if (node.base === 'ctrlStaticTitle') return { bg: P.bg0, fg: P.signal };
  const m = /colorBackground\[\] = \{([^}]*)\}/.exec((node.props || []).join('\n'));
  let bg = 'transparent';
  if (m) { const v = m[1].split(',').map(Number); bg = `rgba(${Math.round(v[0] * 255)},${Math.round(v[1] * 255)},${Math.round(v[2] * 255)},${v[3]})`; }
  return { bg, fg: P[node.ink || 'fg1'] };
}
const fontOf = (node) => { const m = /sizeEx = "([0-9.]+) \*/.exec((node.props || []).join('\n')); return m ? Number(m[1]) : 3.0; };
function textOfNode(node, lang, st) {
  if (st.text[node.idc] !== undefined) return st.text[node.idc];
  if (node.idc === 313854) return st.word;
  if (node.idc === 313855) return st.count;
  if (node.idc === 313932) return st.note;
  if (node.kind === 'sect') return ((st.open || []).includes(node.sec) ? '-  ' : '+  ') + tr(lang, 'eden.' + node.cls);
  if (node.text && node.text.fromStrings) return tr(lang, 'eden.' + node.cls);
  if (node.text && node.text.tk) return tr(lang, node.text.tk);
  if (typeof node.text === 'string' && !node.text.startsWith('\\')) return node.text;
  return '';
}
function box(node, x, y, w, h, u, lang, st, extra) {
  const lk = look(node);
  const props = (node.props || []).join('\n');
  const multi = /0x10/.test(props);
  const style = /style = 1;/.test(props) ? 'right' : (/style = 2;|0x02/.test(props) ? 'center' : 'left');
  const btn = /ctrlButton/.test(node.base);
  let inner = '';
  if (typeof node.text === 'string' && node.text.startsWith('\\eem\\data\\')) inner = `<img src="${LOGO}" style="width:100%;height:100%;object-fit:contain">`;
  else inner = esc(textOfNode(node, lang, st)).replace(/\n/g, '<br>');
  if (node.base === 'ctrlListbox') inner = (extra && extra.rows ? extra.rows : []).map((r, i) => `<div style="padding:0 ${0.8 * u}px;height:${3.6 * u}px;line-height:${3.6 * u}px;${i === 0 ? `background:${rgbCss(G.P.signalDim, 0.85)};color:${G.P.ink}` : ''}">${esc(r)}</div>`).join('');
  if (node.base === 'ctrlEdit') inner = `<span style="color:${G.P.fg3}">help</span>`;
  const f = fontOf(node) * u;
  const css = [`left:${x * u}px`, `top:${y * u}px`, `width:${w * u}px`, `height:${h * u}px`, `background:${lk.bg}`, `color:${lk.fg}`, `font-size:${f * 0.82}px`,
    `line-height:${multi ? f * 0.98 : h * u}px`, `text-align:${btn && !/style = 0;/.test(props) ? 'center' : style}`, multi ? 'white-space:normal' : 'white-space:nowrap', 'overflow:hidden',
    btn || node.base === 'ctrlListbox' ? '' : `padding:0 ${0.3 * u}px`].concat(extra && extra.css ? [extra.css] : []).filter(Boolean).join(';');
  return `<div class="c" title="${esc(node.cls)}" style="${css}">${inner}</div>`;
}
/** The dock at its run-time size (w x h units) in a given state. */
function drawDock(px, py, dw, dh, u, lang, stName, fold, side) {
  const st = stateOf(stName, lang);
  const ledCol = G.RUNTIME_COLORS[st.led] || G.RUNTIME_COLORS.off;
  const out = [`<div class="c" style="left:${px * u}px;top:${py * u}px;width:${dw * u}px;height:${dh * u}px;overflow:hidden">`];
  const tab = st.tab || 0;
  for (const node of G.dock.kids) {
    if (fold) {
      if (!node.rail) continue;
    } else if (node.rail) continue;
    if (!fold && !visOk(node, st.flags)) continue;
    if (node.idc >= 314022 && node.idc <= 314025 && node.idc - 314022 !== tab) continue;
    let { x, y, w, h } = node;
    if (node.anchor) {
      const [k, a, b] = node.anchor;
      if (k === 's') { y = a; h = dh - a - b; } else { y = dh - a; h = b; }
    }
    if (node.page) {
      if (node.idc !== 313870 + tab) continue;
      out.push(`<div class="c" style="left:${x * u}px;top:${y * u}px;width:${w * u}px;height:${h * u}px;overflow:hidden">`);
      for (const it of dockFlow(node.page, h, st.flags, (n) => textOfNode(n, lang, st), st.open)) {
        const rows = it.node.idc === 313887 ? ['Bob - Stratis (2/8)', 'Night ops - Malden (5/8)'] : [];
        out.push(box(it.node, it.x, it.y, it.w, it.h, u, lang, st, { rows }));
      }
      out.push('</div>');
      continue;
    }
    let extra = null;
    if (node.idc === 313853 || node.idc === 314030) extra = { css: `background:${ledCol};border-radius:50%` };
    if (node.idc === 313865 + tab) extra = { css: `color:${G.RUNTIME_COLORS.tabOn}` };
    if (fold && node.idc === 313857) node.text = side === 'right' ? '\u00ab' : '\u00bb';
    if (!fold && node.idc === 313856) node.text = side === 'right' ? '\u00bb' : '\u00ab';
    out.push(box(node, x, y, w, h, u, lang, st, extra));
  }
  out.push('</div>');
  return out.join('');
}
/** Eden's display 313 as a backdrop (positions of the 3den.pbo config, in grid units). */
function drawEden(sw, sh, u) {
  const P = G.P;
  const r = (x, y, w, h, bg, label, extra) => `<div class="c eden" style="left:${x * u}px;top:${y * u}px;width:${w * u}px;height:${h * u}px;background:${bg};${extra || ''}">${label ? `<span>${esc(label)}</span>` : ''}</div>`;
  return [
    r(0, 0, sw, sh, 'linear-gradient(160deg,#5d6a4c,#8a8f6a 45%,#6d7558)', ''),
    r(0, 0, sw, 5, '#1c1c1c', 'File  Edit  View  Attributes  Tools  Help  EEM'),
    r(0, 5, sw, 7, '#262626', 'Eden toolbar'),
    r(0, 12, 60, sh - 21, 'rgba(32,32,32,0.92)', 'Eden left panel (folded tab at x 0 when closed)'),
    r(sw - 60, 12, 60, sh - 22, 'rgba(32,32,32,0.92)', 'Eden right panel'),
    r(0, sh - 4, sw - 60, 4, '#1c1c1c', 'Eden status bar'),
    r(sw - 60, sh - 10, 60, 10, '#3a3a3a', 'PLAY', `color:${P.fg0}`)
  ].join('');
}
function page(title, wpx, hpx, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
html,body{margin:0;width:${wpx}px;height:${hpx}px;overflow:hidden;background:#000;font-family:${FONT}}
.c{position:absolute;box-sizing:border-box}
.eden span{position:absolute;left:6px;top:4px;color:#9a9a9a;font:12px ${FONT};opacity:.8}
</style></head><body>${body}</body></html>`;
}

// ---------------------------------------------------------------- scenarios
const SIZES = [[1920, 1080], [3440, 1440]];
function dockScene(lang, stName, fold, side, wpx, hpx) {
  const u = hpx / 240;
  const sw = wpx / u, sh = 240;
  const tb = [0, 5, sw, 7], pl = [0, 12, 60, sh - 21], pr = [sw - 60, 12, 60, sh - 22], sb = [0, sh - 4, sw - 60, 4];
  const p = dockEdge(side, fold, [0, 0, sw, sh], tb, pl, null, pr, null, sb, [sw - 60, sh - 10, 60, 10]);
  return page(`EEM dock ${stName}`, wpx, hpx, drawEden(sw, sh, u) + drawDock(p[0], p[1], p[2], p[3], u, lang, stName, fold, side));
}
/** Arma's main menu (RscDisplayMain, unit = pixelH * pixelGrid * 2) with the EEM group of fn_mainButton. */
function mainMenuScene(lang, wpx, hpx) {
  const g = hpx / 240;             // one Eden grid unit in px
  const mu = 4 * g;                // main-menu unit
  const cx = wpx / 2;
  const P = G.P;
  const r = (x, y, w, h, bg, label, fg) => `<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${bg};color:${fg || '#ddd'};font:${0.45 * mu}px ${FONT};display:flex;align-items:center;justify-content:center;overflow:hidden">${esc(label || '')}</div>`;
  const out = [r(0, 0, wpx, hpx, 'radial-gradient(circle at 60% 40%,#4b5a63,#151a1d 70%)', '')];
  out.push(r(0, 2 * mu, wpx, 2 * mu, 'rgba(0,0,0,0.75)', ''));
  ['SINGLEPLAYER', 'MULTIPLAYER', 'TUTORIALS', 'OPTIONS'].forEach((t, i) => out.push(r(cx + [-25, -15, 5, 15][i] * mu, 2 * mu, 10 * mu, 2 * mu, 'transparent', t)));
  out.push(r(wpx - 12 * mu, 2 * mu, 8 * mu, 2 * mu, 'rgba(255,255,255,0.06)', 'Profile (1005)'));
  out.push(r(wpx - 4 * mu, 2 * mu, 2 * mu, 2 * mu, 'rgba(255,255,255,0.1)', 'P'));
  out.push(r(wpx - 2 * mu, 2 * mu, 2 * mu, 2 * mu, 'rgba(160,40,40,0.8)', 'X'));
  out.push(r(cx - 25 * mu, 4 * mu, 10 * mu, 8 * mu, 'rgba(0,0,0,0.45)', 'SP drop-down (1001, on hover)'));
  out.push(r(wpx - 22 * mu, hpx - 9 * mu, 20 * mu, 6 * mu, 'rgba(0,0,0,0.5)', 'Info boxes (1030-1033)'));
  // fn_mainButton: x = safeZoneX + 4 px, top = bottom of 1011 + 4 px, 12 units wide, rows 1.5 units.
  const gx = 4, gy = 4 * mu + 4, gw = 12 * mu, rh = 1.5 * mu;
  const labels = [tr(lang, 'mb.app'), tr(lang, 'mb.sessions'), tr(lang, 'es.off')];
  labels.forEach((t, i) => out.push(`<div class="c" style="left:${gx}px;top:${gy + i * rh}px;width:${gw}px;height:${rh - 2}px;background:rgba(0,0,0,0.6);color:${i === 0 ? P.signal : '#fff'};font:${0.75 * mu}px ${FONT};line-height:${rh - 2}px;padding-left:${i === 0 ? 1.4 * mu : 0.3 * mu}px;white-space:nowrap;overflow:hidden">${i === 0 ? `<img src="${LOGO}" style="position:absolute;left:${0.2 * mu}px;top:${0.15 * mu}px;height:${rh - 0.3 * mu}px">` : ''}${esc(t)}</div>`));
  return page('EEM main menu', wpx, hpx, out.join(''));
}
function creditsScene(lang, wpx, hpx) {
  const u = hpx / 240;
  const d = G.DIALOGS.find((x) => x.cls === 'RscDisplayEEMAbout');
  const ox = wpx / 2 - (d.bw / 2) * u, oy = hpx / 2 - (d.bh / 2) * u;
  const P = G.P;
  const out = [`<div class="c" style="left:0;top:0;width:${wpx}px;height:${hpx}px;background:linear-gradient(160deg,#5d6a4c,#6d7558)"></div>`,
    `<div class="c" style="left:0;top:0;width:${wpx}px;height:${hpx}px;background:${rgbCss(P.bg0, 0.6)}"></div>`];
  const verText = tr(lang, 'about.version', '0.6.0');
  for (const it of d.items) {
    const x = ox + it.x * u, y = oy + it.y * u, w = it.w * u, h = it.h * u;
    if (it.full) continue;
    if (it.logo) { out.push(`<img class="c" src="${LOGO}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">`); continue; }
    if (it.base === 'ctrlStaticBackground' || (it.fill && !it.text && it.base !== 'ctrlButton')) { out.push(`<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${P[it.fill] || P.bg1}"></div>`); continue; }
    let t = it.text || '';
    if (S.en[t] !== undefined) t = tr(lang, t);
    if (it.idc === 313954) t = verText;
    const btn = it.base === 'ctrlButton';
    const lk = btn ? ({ sec: { bg: P.bg3, fg: P.fg0 }, pri: { bg: P.signal, fg: P.ink } }[it.kind] || { bg: P.bg3, fg: P.fg0 }) : { bg: it.fill ? P[it.fill] : 'transparent', fg: P[it.ink] || P.fg1 };
    const f = (it.font || 3) * u;
    const multi = /0x10/.test(String(it.style || ''));
    out.push(`<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${lk.bg};color:${lk.fg};font:${f * 0.82}px ${FONT};line-height:${multi ? f : h}px;${btn ? 'text-align:center;' : `padding-left:${0.3 * u}px;`}white-space:${multi ? 'normal' : 'nowrap'};overflow:hidden">${esc(t)}</div>`);
  }
  return page('EEM credits', wpx, hpx, out.join(''));
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const jobs = [];
  for (const [w, h] of SIZES) {
    for (const lang of ['en', 'fr']) {
      jobs.push([`dock_offline_${lang}_${w}x${h}`, dockScene(lang, 'offline', false, 'left', w, h), w, h]);
      jobs.push([`dock_session_${lang}_${w}x${h}`, dockScene(lang, 'session', false, 'left', w, h), w, h]);
      jobs.push([`dock_member_${lang}_${w}x${h}`, dockScene(lang, 'member', false, 'left', w, h), w, h]);
      jobs.push([`dock_settings_${lang}_${w}x${h}`, dockScene(lang, 'settings', false, 'left', w, h), w, h]);
      jobs.push([`dock_folded_${lang}_${w}x${h}`, dockScene(lang, 'session', true, 'left', w, h), w, h]);
    }
    jobs.push([`dock_session_right_en_${w}x${h}`, dockScene('en', 'session', false, 'right', w, h), w, h]);
    jobs.push([`mainmenu_en_${w}x${h}`, mainMenuScene('en', w, h), w, h]);
    jobs.push([`mainmenu_fr_${w}x${h}`, mainMenuScene('fr', w, h), w, h]);
    jobs.push([`credits_en_${w}x${h}`, creditsScene('en', w, h), w, h]);
    jobs.push([`credits_fr_${w}x${h}`, creditsScene('fr', w, h), w, h]);
  }
  const edge = [String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`, String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`].find((p) => fs.existsSync(p));
  for (const [name, html, w, h] of jobs) {
    const hp = path.join(OUT, name + '.html');
    fs.writeFileSync(hp, html);
    if (process.argv.includes('--html')) continue;
    if (!edge) { console.error('dock_preview: Microsoft Edge not found, HTML only'); continue; }
    execFileSync(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${w},${h}`,
      `--screenshot=${path.join(OUT, name + '.png')}`, 'file:///' + hp.replace(/\\/g, '/')], { stdio: 'ignore' });
  }
  console.log(`dock_preview: ${jobs.length} previews in ${path.relative(ROOT, OUT)}`);
}
main();
