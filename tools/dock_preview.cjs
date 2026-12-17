'use strict';
// Static previews of the in-game UI, drawn FROM the layout data of tools/gen_dock.cjs (the same
// tables that write config.cpp and fn_dockGeom.sqf), so a preview cannot drift from the build.
//
//   node tools/dock_preview.cjs            HTML + PNG (headless Edge) in build/dock-preview/
//   node tools/dock_preview.cjs --html     HTML only
//   node tools/dock_preview.cjs --shots    only the pictures of the docs and the site: the panel (or a dialog)
//                                          alone on plain black, in build/dock-preview/shots/ (tools/shots.cjs)
//
// What it shows: the dock in its main states, folded, at Normal width, in English and French at
// 1024x768, 1920x1080 and 3440x1440, plus UI sizes Small / Large and the Compact / Wide widths at
// 1920x1080; the EEM buttons on Arma's main menu and the credits page.
// What it assumes (an estimate, not the engine): one Eden grid unit is screen height / 240 pixels at
// UI size Normal (about 6 px at 1440p, measured on a 3440x1440 screenshot where Eden's 60-unit right
// panel is ~361 px wide); fonts are a sans at sizeEx x unit; Eden's own controls are drawn at the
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
const LOGO = 'data:image/png;base64,' + fs.readFileSync(path.join(ROOT, 'assets', 'arma', 'logo_small.png')).toString('base64');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tr = (lang, key, ...a) => {
  let t = S[lang][key];
  if (typeof t !== 'string') t = S.en[key];
  if (typeof t !== 'string') throw new Error('dock_preview: no text for ' + key);
  a.forEach((v, i) => { t = t.split('%' + (i + 1)).join(String(v)); });
  return t;
};
const rgbCss = (hex, a) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return `rgba(${v.join(',')},${a === undefined ? 1 : a})`; };

// JS twins of the run-time SQF
/** fn_dockEdge: [x, y, w, h] in the same unit as the inputs (wu: the panel width setting). */
function dockEdge(side, fold, sa, tb, pl, tl, pr, trr, sb, play, wu) {
  let top = sa[1] + 12, bot = sa[1] + sa[3] - 4;
  if (tb) top = tb[1] + tb[3];
  if (sb) bot = sb[1];
  const inside = (r) => r[0] < sa[0] + sa[2] && r[0] + r[2] > sa[0];
  let l = sa[0];
  for (const r of [pl, tl]) if (r && inside(r)) l = Math.max(l, r[0] + r[2]);
  let rr = sa[0] + sa[2];
  for (const r of [pr, trr]) if (r && inside(r)) rr = Math.min(rr, r[0]);
  let w = Math.min(wu || 60, Math.max((rr - l) * 0.5, 60)), h = Math.max(bot - top, 40);
  if (fold) { w = G.RAIL_W; h = G.RAIL_H; }
  const x = side === 'right' ? rr - w : l;
  if (play && x < play[0] + play[2] && play[0] < x + w && top + h > play[1]) h = Math.max(play[1] - top, 18);
  return [x, top, w, h];
}
const DF = require('./lib/dock_flow.cjs');
const visOk = DF.visOk;

// States
const VERSIONS = [[12, 'before the bridge', 0, 'Alice', '18:02'], [13, 'night ops', 0, 'Bob', '18:21'], [14, 'auto', 0, 'Alice', '18:40']];
function stateOf(name, lang) {
  const nl = '\n';
  const T = (k, ...a) => tr(lang, k, ...a);
  const st = { flags: {}, text: {}, checked: {}, word: T('dock.word.offline'), led: 'off', count: '', note: '', tab: 0, open: null, lists: {}, sel: {} };
  const radios = (mode) => { st.text[314123] = (mode === 'lan' ? '(o) ' : '( ) ') + T('dock.hs.mode.lan'); st.text[314124] = (mode === 'tunnel' ? '(o) ' : '( ) ') + T('dock.hs.mode.tunnel'); st.text[314125] = (mode === 'shared' ? '(o) ' : '( ) ') + T('dock.hs.mode.shared'); };
  const settings = () => {
    st.text[313912] = '[X] ' + T('dock.set.peers'); st.text[313913] = '[ ] ' + T('dock.set.active'); st.text[313914] = '[X] ' + T('dock.set.toasts'); st.text[314214] = '[X] ' + T('dock.set.unsynced');
    st.text[313976] = '[X] ' + T('dock.set.mapMem'); st.text[313977] = '[X] ' + T('dock.set.pingSnd'); st.text[313968] = '[ ] ' + T('dock.set.edenStart');
    st.text[314020] = T('dock.lc.setOff'); st.text[313908] = T('dock.auto.off'); st.text[313915] = T('dock.side', T('dock.side.left'));
    st.text[314018] = T('lang.label', lang === 'fr' ? 'Français' : 'English');
    st.text[314160] = 'Alice, ' + (lang === 'fr' ? 'Français' : 'English');
    st.text[314161] = T('eden.EEM_SetW1') + ', ' + T('dock.side.left');
    st.text[314162] = 'ws://127.0.0.1:8091';
    st.text[314164] = T('dock.lc.setOff');
  };
  settings();
  // Public or Private for the next session (profile EEM_hostVisibility, public by default).
  const visPick = (v) => {
    st.text[314262] = (v === 'public' ? '(o) ' : '( ) ') + T('dock.vis.pub');
    st.text[314263] = (v === 'private' ? '(o) ' : '( ) ') + T('dock.vis.priv');
    st.text[314264] = T(v === 'private' ? 'dock.vis.notePriv' : 'dock.vis.notePub');
  };
  visPick('public');
  st.text[314017] = T('dock.howto', nl);
  st.text[314015] = T('dock.share.friendShort', 'Altis');
  st.text[314135] = T('dock.joinCard');
  st.text[313881] = T('dock.connect');
  const inSession = (host) => {
    Object.assign(st.flags, { inS: true, on: true, host, roleHost: host, codeHost: host });
    st.word = T('dock.word.session'); st.led = 'session'; st.count = T('dock.count', 3);
    st.text[314010] = T('dock.st.session', 'Alice - Altis', T(host ? 'dock.role.host' : 'dock.role.member'), 3, T('dock.sync.ok'));
    st.text[314021] = T(host ? 'dock.next.sessionHost' : 'dock.next.sessionMember');
    st.text[313880] = [host ? T('dock.share.code', 'K7Q2-9F') : T('dock.share.session', 'sess_k7q2'), host ? T('dock.share.outside', 8091) : T('dock.share.member')].join(nl);
    // Public or private, and the Addresses card (fn_dockRefresh).
    st.text[314265] = T('dock.vis.statePub');
    st.text[314266] = T('dock.vis.makePriv');
    st.text[314274] = T('dock.share.addr', 'ws://192.168.1.20:8091');
    st.text[314272] = T('dock.copy.note');
    st.text[314138] = host ? T('dock.inviteCard.host', 'K7Q2-9F') : T('dock.inviteCard.member');
    st.text[314141] = T('dock.code.off');
    st.text[314142] = '[ ] ' + T('dock.code.toggle');
    st.text[314143] = T(host ? 'dock.code.helpHost' : 'dock.code.helpMember');
    st.text[314148] = T('dock.versions.state', 3, '#14 auto');
    st.text[314069] = T('dock.save.unsaved', 'night_ops_eem');
    st.text[314071] = T('dock.safety.count', 3);
    st.lists[314072] = [
      T('dock.safety.row', '12-8 18:40:12', 'night_ops', 61, T('dock.safety.why.manual')),
      T('dock.safety.row', '12-8 18:21:03', 'night_ops', 58, T('dock.safety.why.restore')),
      T('dock.safety.row', '12-7 21:10:44', 'night_ops', 40, T('dock.safety.why.resync'))
    ];
    st.text[313893] = T('dock.br.state', 'main', 2);
    st.text[313978] = T('mfile.status.synced', 14);
    st.text[314037] = T('dock.sync.line', T('dock.sync.ok'), 4);
    st.text[313903] = T('dock.br.help');
    st.text[314115] = '';
    st.lists[313904] = VERSIONS.map((v) => `#${v[0]}   ${v[1]}   -   ${v[3]}   ${v[4]}`);
    st.lists[313898] = [' * main [42]  - Alice Bob', '   alice-copy [6]', '   bob-copy [3] ' + T('dock.br.merged')];
    st.lists[313890] = [T('dock.people.you', 'Alice', 'main'), 'Bob  [main]', 'Chloé  [bob-copy]  ' + T('dock.people.editing')];
    st.text[313892] = T('dock.people.other', 3) + ', ' + T('dock.people.else', 1);
  };
  const hostCard = (mode) => { st.text[314066] = T('dock.hostCard.' + mode); radios(mode); };
  st.text[314069] = st.text[314069] || T('dock.save.saved', 'night_ops');
  st.text[314071] = st.text[314071] || T('dock.safety.none');
  if (name === 'offline' || name === 'settings' || name === 'folded' || name === 'help') {
    st.text[314010] = T('dock.st.offline');
    st.text[314021] = T('dock.next.offline');
    Object.assign(st.flags, { canHost: true, hx: true });
    hostCard('lan');
    st.text[314061] = [T('dock.hs.srv.stopped'), T('dock.hs.addrs.none')].join(nl);
    st.text[314064] = T('dock.hs.btn.srvStart');
    st.text[314139] = T('dock.publicCard', 'ws://127.0.0.1:8091', T('dock.addr.okOff'));
    if (name === 'settings') { st.tab = 4; st.open = ['panel']; }
    if (name === 'help') st.tab = 3;
  } else if (name === 'hostLan') {
    inSession(true);
    Object.assign(st.flags, { hx: true });
    st.note = T('dock.host.done');
  } else if (name === 'hostTunnel') {
    inSession(true);
    Object.assign(st.flags, { hx: true, hmTunnel: true });
    st.text[314061] = [T('dock.hs.srv.running', 8091), T('dock.hs.tun.up'), T('dock.hs.addrs', 'wss://alice.trycloudflare.com')].join(nl);
    st.open = ['invite'];
    st.note = T('dock.invite.copied');
  } else if (name === 'member') {
    inSession(false);
    st.open = ['code'];
  } else if (name === 'work') {
    st.text[314213] = T('dock.un.entry', 3);
    inSession(true);
    st.tab = 2;
    st.note = T('dock.mission.where', 'night_ops', 'Altis');
  } else if (name === 'merge') {
    inSession(false);
    st.tab = 2;
    st.flags.pend = true;
    st.text[314146] = T('dock.merge.state', 58);
    st.text[313903] = T('dock.merge.breakdown', 'bob-copy', 'main', 58, 0) + nl + T('dock.merge.how');
    st.text[313897] = T('dock.merge.keep', T('dock.merge.mine'));
    st.text[313896] = T('dock.merge.keep', T('dock.merge.theirs'));
    st.lists[314075] = [
      '[' + T('dock.merge.theirs') + ']  entity Land_Cargo_HQ_V1_F: position and rotation',
      '[' + T('dock.merge.mine') + ']  entity B_Soldier_F: loadout',
      '[' + T('dock.merge.mine') + ']  mission attribute Intel.overcast: ours 0.3, theirs 0.7'
    ];
    st.note = T('dock.merge.blocked', 'bob-copy', 'main', 58);
    st.noteType = 1;
  } else if (name === 'people') {
    inSession(true);
    st.tab = 1;
  } else if (name === 'world') {
    inSession(false);
    Object.assign(st.flags, { world: true, sw: true, stay: true });
    st.text[313964] = T('dock.world.warn', 'Stratis', '');
    st.text[313966] = T('dock.switchTo', 'Stratis');
  } else if (name === 'missionChanged') {
    inSession(true);
    st.flags.mch = true;
    st.note = T('dock.mission.kept');
  } else if (name === 'safety') {
    inSession(true);
    st.tab = 2;
    st.open = ['safety'];
    st.note = T('dock.safety.kept', 'safe7', 61);
  } else if (name === 'addons' || name === 'addonsMember' || name === 'addonsEmpty') {
    if (name === 'addonsEmpty') { st.text[314010] = T('dock.st.offline'); st.text[314021] = T('dock.next.offline'); } else inSession(name === 'addons');
    st.tab = 5;
    const mods = name === 'addonsEmpty' ? [] : [
      ['3den Enhanced  7.9.2  - ' + T('dock.ad.official'), T('dock.ad.on'), true],
      ['ACE Eden attributes  3.18  - ' + T('dock.ad.community'), T('dock.ad.off'), false],
      ['Object Scaler  1.4  - ' + T('dock.ad.official'), T('dock.ad.blocked'), true],
      ['ZEN compositions', T('dock.ad.auto'), null],
      ['Old Eden tool', T('dock.ad.unsupported'), null]
    ];
    mods.slice(0, 4).forEach((m, i) => { st.flags['ad' + i] = true; st.text[314081 + i] = m[0]; st.text[314085 + i] = m[1]; st.checked[314208 + i] = m[2]; });
    st.flags.adMore = mods.length > 4;
    st.text[314090] = T('dock.ad.more', Math.max(0, mods.length - 4));
    st.text[314097] = T('dock.ad.polNow', T('eden.EEM_AdPolRev'));
    st.text[314096] = T('dock.ad.diag'); st.checked[314212] = false;
  } else if (name.startsWith('report')) {
    // The four states of the problem report view (fn_dockRefresh): idle with the plan, creating
    // (with the performance capture), done, failed.
    const bs = String.fromCharCode(92);
    st.tab = 7;
    st.text[314010] = T('dock.st.offline');
    st.text[314021] = T('dock.next.offline');
    Object.assign(st.flags, { repDumps: true, repMission: true, repPerf: true });
    const busy = name === 'reportBusy', done = name === 'reportDone', err = name === 'reportError';
    st.flags.repBusy = busy; st.flags.repDone = done;
    st.flags.repIdle = name === 'report' || err;
    st.flags.repPlan = name === 'report';
    st.flags.repRes = busy || done || err;
    st.checked[314228] = done; st.checked[314232] = true;
    st.text[314242] = T('dock.rep.plan', 14, T('dock.rep.mb', lang === 'fr' ? '2,3' : '2.3')) + ' ' + T('dock.rep.planSkip', 'logs/rpt/Arma3_x64_2026-11-30_18-22-40.rpt');
    if (busy) st.text[314235] = T('dock.rep.busyPerf', 23);
    if (done) st.text[314235] = T('dock.rep.done', ['C:', 'Users', 'Alice', 'AppData', 'Local', 'EEM', 'reports', 'eem-report-20261209-1412.zip'].join(bs));
    if (err) st.text[314235] = T('dock.rep.failed', 'zip: disk full');
  } else if (name === 'unsynced' || name === 'unsyncedEmpty') {
    inSession(true);
    st.tab = 6;
    if (name === 'unsynced') {
      st.flags.un = true; st.flags.unSel = true; st.flags.unAct = true;
      st.lists[314218] = ['Rifleman (alpha_1) · Init  x3', 'Mission · Respawn delay', 'Ammo crate · Scale  [Object Scaler]', T('dock.un.standing'), '12 · [rhsusf]', 'Deformer'];
      st.text[314219] = T('unsynced.why.code_off');
      st.text[314220] = T('unsynced.do.code_off');
      st.text[314221] = T('dock.un.act.codeOn');
    }
  } else if (name === 'confirm') {
    inSession(true);
    st.tab = 2;
    st.flags.confirm = true;
    st.text[314104] = T('dock.confirm.restore', 13);
  }
  if (name === 'invite') {
    // Session tab right after Start hosting, the Invite card open (Public / Make it private in it).
    inSession(true);
    Object.assign(st.flags, { hx: true });
    st.open = ['invite'];
    st.note = T('dock.host.done');
  } else if (name === 'addresses') {
    inSession(true);
    Object.assign(st.flags, { hx: true });
    st.open = ['addr'];
    st.note = T('dock.copy.done', T('dock.copy.what.code'), 'K7Q2-9F');
  } else if (name === 'hostCard' || name === 'hostCardPriv') {
    // Before hosting: the Host card open, Public or Private picked before Start hosting.
    st.text[314010] = T('dock.st.offline');
    st.text[314021] = T('dock.next.offline');
    Object.assign(st.flags, { canHost: true, hx: true });
    hostCard('lan');
    st.text[314061] = [T('dock.hs.srv.stopped'), T('dock.hs.addrs.none')].join(nl);
    st.text[314064] = T('dock.hs.btn.srvStart');
    st.text[314139] = T('dock.publicCard', 'ws://127.0.0.1:8091', T('dock.addr.okOff'));
    if (name === 'hostCardPriv') { visPick('private'); st.note = T('dock.vis.pickedPriv'); }
    st.open = ['host'];
  } else if (name === 'import') {
    // Work > Import session > Look at this file: what the file holds and what the import does here,
    // the host's "Replace this session" (fn_sessImport show, fn_dockRefresh).
    inSession(true);
    st.tab = 2;
    Object.assign(st.flags, { imp: true, impReady: true, impCan: true, impSwap: true });
    st.text[314286] = [T('imp.warn.replace'), T('imp.warn.terrain', 'Tanoa', 'Altis'), T('imp.info', 'Operation Harbor', 'Tanoa', '412 KB'), T('imp.info2', 214, 9, 2, '2026-12-15 09:30 UTC')].join(nl);
    st.text[313923] = T('imp.visPriv');
    st.open = [];
  } else if (name === 'peoplePrefs') {
    // People: one person kept out after a kick, and an offer of editor preferences waiting.
    inSession(true);
    st.tab = 1;
    Object.assign(st.flags, { epOff: true, epBak: true });
    st.lists[313890] = st.lists[313890].concat([T('dock.people.banned', 'Dave', '19:40 UTC')]);
    st.ink = { 313890: [null, null, null, '#999999'] };
    st.text[313892] = T('dock.people.other', 3) + ', ' + T('dock.people.else', 1);
    st.text[314291] = T('eprefs.state.offer', 'Bob');
    st.text[314292] = T('eprefs.offerHead', 'Bob');
    st.lists[314299] = [
      T('eprefs.row', T('eprefs.item.gridT'), '1', '0.5'),
      T('eprefs.row', T('eprefs.item.gridR'), '15', '5'),
      T('eprefs.row', T('eprefs.item.surfSnap'), T('eprefs.off'), T('eprefs.on')),
      T('eprefs.row', T('eprefs.item.camSpeed'), '1', '2.5')
    ];
    st.sel[314299] = -1;
    st.text[314298] = '[ ] ' + T('eprefs.mute');
    st.open = ['eprefs'];
  } else if (name === 'keys') {
    // Settings > Keyboard shortcuts (fn_keysDock paint): the defaults of fn_keys, one changed.
    inSession(true);
    st.tab = 8;
    const ctrl = T('keys.mod.ctrl'), shift = T('keys.mod.shift'), alt = T('keys.mod.alt');
    const keys = [[ctrl, shift, 'E'], [ctrl, shift, 'B'], [ctrl, shift, 'H'], [ctrl, shift, 'C'], [ctrl, shift, 'M'], [ctrl, alt, 'X'], [alt, 'Q']];
    G.DYN.filter((d) => d[0] >= 314249 && d[0] <= 314255).forEach((d, i) => { st.text[d[0]] = T('keys.row', T(d[1][0].split(':')[1]), keys[i].join('+')); });
    st.text[314259] = T('keys.state.changed', 1);
    st.note = T('keys.note.set', T('keys.act.exportHistory'), [ctrl, alt, 'X'].join('+'));
  } else if (name === 'cmd') {
    // Settings > Command line: the line typed, then its answer, wrapped (fn_cmdOut paint).
    inSession(true);
    st.tab = 4;
    st.open = ['cmd'];
    const wrap = (t, n) => { const rows = []; let cur = ''; for (const w of t.split(' ')) { if (cur && (cur.length + 1 + w.length) > n) { rows.push(cur); cur = '  ' + w; } else cur = cur ? cur + ' ' + w : w; } if (cur) rows.push(cur); return rows; };
    st.lists[314261] = ['> help'].concat(...['cmd.help.session', 'cmd.help.versions', 'cmd.help.files'].map((k) => wrap(T(k), 52)), wrap(T('cmd.helpFoot'), 52));
    st.sel[314261] = -1;
    st.ink = { 314261: [G.RUNTIME_COLORS.footOff] };
    st.cmdLine = 'help';
  }
  if (!st.open) st.open = [DF.defaultOpen(st.tab, st.flags)].filter(Boolean);
  return st;
}

// Drawing
const FONT = "'Segoe UI Variable Text','Segoe UI','Roboto Condensed',sans-serif";
function look(node) {
  const P = G.P;
  if (node.base === 'ctrlButton' || node.base === 'ctrlButtonToolbar') {
    const k = node.kind || 'sec';
    return {
      sec: { bg: P.bg3, fg: P.fg0 }, pri: { bg: P.signal, fg: P.ink }, danger: { bg: P.bg3, fg: P.err },
      ghost: { bg: 'transparent', fg: P.fg1 }, tab: { bg: 'transparent', fg: P.fg2 }, card: { bg: P.bg2, fg: P.fg0 }
    }[k] || { bg: 'transparent', fg: P.fg1 };
  }
  if (node.base === 'ctrlListbox') return { bg: rgbCss(P.bg0, 0.9), fg: P.fg1 };
  if (node.base === 'ctrlEdit') return { bg: rgbCss(P.bg0, 0.95), fg: P.fg0 };
  if (node.base === 'ctrlStaticBackground') return { bg: P[node.tint || 'bg1'], fg: P.fg1 };
  if (node.base === 'ctrlStaticTitle') return { bg: P.bg0, fg: P.fg0 };
  const m = /colorBackground\[\] = \{([^}]*)\}/.exec((node.props || []).join('\n'));
  let bg = 'transparent';
  if (m) { const v = m[1].split(',').map(Number); bg = `rgba(${Math.round(v[0] * 255)},${Math.round(v[1] * 255)},${Math.round(v[2] * 255)},${v[3]})`; }
  return { bg, fg: P[node.ink || 'fg1'] };
}
const fontOf = (node) => { const m = /sizeEx = "([0-9.]+) \*/.exec((node.props || []).join('\n')); return m ? Number(m[1]) : 3.0; };
function textOfNode(node, lang, st) {
  if (node.kind === 'card') return ((st.open || []).includes(node.card) ? '-  ' : '+  ') + tr(lang, 'eden.' + node.cls);
  if (st.text[node.idc] !== undefined) return st.text[node.idc];
  if (node.idc === 313854) return st.word;
  if (node.idc === 313855) return st.count;
  if (node.idc === 313932) return st.note;
  if (node.text === undefined || node.text === null) return '';
  if (typeof node.text === 'object' && node.text.tk) return tr(lang, node.text.tk);
  if (typeof node.text === 'string' && node.text.startsWith('\\')) return '';
  if (typeof node.text === 'string' && node.text !== '') return node.text;
  if (node.text !== '' && S.en['eden.' + node.cls] !== undefined) return tr(lang, 'eden.' + node.cls);
  return '';
}
const ICONS = {
  'tb_eem_ca.paa': null,
  'tb_copy_ca.paa': '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="6.5" width="10" height="10" rx="1.5"/><path d="M13.5 6.5V4.5a1 1 0 0 0-1-1h-8a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h2"/></svg>',
  'arrow_ca.paa': '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="7" r="3.2"/><path d="M4 17c.8-3.2 3.2-5 6-5s5.2 1.8 6 5"/></svg>'
};
function iconHtml(path, color) {
  const f = path.split('\\').pop();
  if (ICONS[f]) return `<div style="width:100%;height:100%;color:${color}">${ICONS[f]}</div>`;
  return `<img src="${LOGO}" style="width:100%;height:100%;object-fit:contain">`;
}
function box(node, x, y, w, h, u, lang, st, extra) {
  // Eden's ctrlCheckbox: a white square, ticked when checked (textureChecked_ca), faint when disabled.
  if (node.base === 'ctrlCheckbox') {
    const on = st.checked && st.checked[node.idc];
    const s = Math.min(w, h) * 0.62 * u;
    const css = [`left:${x * u + (w * u - s) / 2}px`, `top:${y * u + (h * u - s) / 2}px`, `width:${s}px`, `height:${s}px`, `border:${Math.max(1, 0.35 * u)}px solid #fff`,
      'box-sizing:border-box', `opacity:${on === undefined || on === null ? 0.25 : 0.85}`, 'color:#fff', `font-size:${s * 0.9}px`, `line-height:${s * 0.8}px`, 'text-align:center'];
    return `<div class="c" title="${esc(node.cls)}" style="${css.join(';')}">${on ? '&#10003;' : ''}</div>`;
  }
  const lk = look(node);
  const props = (node.props || []).join('\n');
  const multi = /0x10/.test(props) || node.multi;
  const style = /style = 1;/.test(props) ? 'right' : (/style = 2;|0x02/.test(props) ? 'center' : 'left');
  const btn = /ctrlButton/.test(node.base);
  let inner;
  if (typeof node.text === 'string' && node.text.startsWith('\\')) inner = iconHtml(node.text, (extra && extra.fg) || G.P.fg1);
  else inner = esc(textOfNode(node, lang, st)).replace(/\n/g, '<br>');
  if (node.base === 'ctrlListbox') {
    const sel = st.sel && st.sel[node.idc] !== undefined ? st.sel[node.idc] : 0;
    const ink = (st.ink && st.ink[node.idc]) || [];
    inner = (st.lists[node.idc] || (node.idc === 313887 ? ['Bob - Stratis (2/8)', 'Night ops - Malden (5/8)'] : [])).map((r, i) => `<div style="padding:0 ${0.8 * u}px;height:${4.4 * u}px;line-height:${4.4 * u}px;white-space:nowrap;overflow:hidden;${i === sel ? `background:${rgbCss(G.P.signalDim, 0.85)};color:${G.P.ink}` : (ink[i] ? `color:${ink[i]}` : '')}">${esc(r)}</div>`).join('');
  }
  if (node.base === 'ctrlEdit') inner = st.cmdLine ? `<span style="color:${G.P.fg0};padding-left:${0.6 * u}px">${esc(st.cmdLine)}</span>` : `<span style="color:${G.P.fg3};padding-left:${0.6 * u}px">help</span>`;
  const f = fontOf(node) * u;
  const fg = (extra && extra.fg) || lk.fg;
  const css = [`left:${x * u}px`, `top:${y * u}px`, `width:${w * u}px`, `height:${h * u}px`, `background:${lk.bg}`, `color:${fg}`, `font-size:${f * 0.8}px`,
    `line-height:${multi ? f * 1.02 : h * u}px`, `text-align:${btn && node.kind !== 'card' && !/style = 0;/.test(props) ? 'center' : style}`, multi ? 'white-space:normal' : 'white-space:nowrap', 'overflow:hidden',
    btn ? `padding:0 ${node.kind === 'card' ? 1 * u : 0}px` : `padding:0 ${0.3 * u}px`, btn && node.kind !== 'tab' && node.kind !== 'ghost' ? `border-radius:${0.6 * u}px` : ''].concat(extra && extra.css ? [extra.css] : []).filter(Boolean).join(';');
  return `<div class="c" title="${esc(node.cls)}" style="${css}">${inner}</div>`;
}
/** The dock at its run-time size (dw x dh units) in a given state. */
function drawDock(px, py, dw, dh, u, lang, stName, fold, side) {
  const st = stateOf(stName, lang);
  const ledCol = G.RUNTIME_COLORS[st.led] || G.RUNTIME_COLORS.off;
  const out = [`<div class="c" style="left:${px * u}px;top:${py * u}px;width:${dw * u}px;height:${dh * u}px;overflow:hidden">`];
  const tab = st.tab;
  for (const node of G.dock.kids) {
    if (fold) { if (!node.rail) continue; } else if (node.rail) continue;
    if (!fold && !visOk(node, st.flags)) continue;
    if (node.idc >= 314022 && node.idc <= 314024 && node.idc - 314022 !== tab) continue;
    let { y, h } = node;
    let [x, w] = fold ? [node.x, node.w] : G.placeX(node, dw);
    if (node.anchor) { const [k, a, b] = node.anchor; if (k === 's') { y = a; h = dh - a - b; } else { y = dh - a; h = b; } }
    if (node.page) {
      if (node.idc !== 313870 + tab) continue;
      out.push(`<div class="c" style="left:${x * u}px;top:${y * u}px;width:${w * u}px;height:${h * u}px;overflow:hidden">`);
      for (const it of DF.flow(node.page, h, st.flags, (n) => textOfNode(n, lang, st), st.open, G.GEOM, dw)) out.push(box(it.node, it.x, it.y, it.w, it.h, u, lang, st));
      out.push('</div>');
      continue;
    }
    let extra = null;
    if (node.idc === 313853 || node.idc === 314030) extra = { css: `background:${ledCol};border-radius:50%` };
    if (node.idc >= 313865 && node.idc <= 313867) extra = { fg: node.idc - 313865 === tab ? G.RUNTIME_COLORS.tabOn : G.RUNTIME_COLORS.tabOff };
    if (node.idc >= 314155 && node.idc <= 314157) extra = { fg: node.idc - 314155 === tab ? G.RUNTIME_COLORS.tabOn : G.RUNTIME_COLORS.tabOff };
    if (node.idc === 313868 || node.idc === 313869) extra = { fg: (node.idc === 313868 ? 3 : 4) === tab ? G.RUNTIME_COLORS.footOn : G.RUNTIME_COLORS.footOff };
    if ([314130, 314131, 314132].includes(node.idc)) extra = { fg: node.idc === 314131 ? G.RUNTIME_COLORS.footOn : G.RUNTIME_COLORS.footOff };
    if (node.idc === 313932) extra = { fg: G.RUNTIME_COLORS['note' + (st.noteType || 0)] };
    if (fold && node.idc === 313857) node.text = side === 'right' ? '«' : '»';
    if (!fold && node.idc === 313856) node.text = side === 'right' ? '»' : '«';
    out.push(box(node, x, y, w, h, u, lang, st, extra));
  }
  out.push('</div>');
  return out.join('');
}
/** Eden's display 313 as a backdrop (positions of the 3den.pbo config, in grid units). */
function drawEden(sw, sh, u) {
  const r = (x, y, w, h, bg, label, extra) => `<div class="c eden" style="left:${x * u}px;top:${y * u}px;width:${w * u}px;height:${h * u}px;background:${bg};${extra || ''}">${label ? `<span>${esc(label)}</span>` : ''}</div>`;
  return [
    r(0, 0, sw, sh, 'linear-gradient(160deg,#5d6a4c,#8a8f6a 45%,#6d7558)', ''),
    r(0, 0, sw, 5, '#1c1c1c', 'File  Edit  View  Attributes  Tools  Help  EEM'),
    r(0, 5, sw, 7, '#262626', 'Eden toolbar'),
    r(0, 12, 60, sh - 21, 'rgba(32,32,32,0.92)', 'Eden left panel'),
    r(sw - 60, 12, 60, sh - 22, 'rgba(32,32,32,0.92)', 'Eden right panel'),
    r(0, sh - 4, sw - 60, 4, '#1c1c1c', 'Eden status bar'),
    r(sw - 60, sh - 10, 60, 10, '#3a3a3a', 'PLAY', 'color:#eee')
  ].join('');
}
function page(title, wpx, hpx, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
html,body{margin:0;width:${wpx}px;height:${hpx}px;overflow:hidden;background:#000;font-family:${FONT}}
.c{position:absolute;box-sizing:border-box}
.eden span{position:absolute;left:6px;top:4px;color:#9a9a9a;font:12px ${FONT};opacity:.8}
</style></head><body>${body}</body></html>`;
}

// Scenarios
// One grid unit is pixelGrid / 2 px; pixelGrid follows the screen height and the UI size, so a
// screen is about 240 units high at UI size Normal (Small x0.82, Large x1.18 on the unit).
const SIZES = [[1024, 768], [1920, 1080], [3440, 1440]];
const UI = { small: 0.82, normal: 1, large: 1.18 };
function dockScene(lang, stName, fold, side, wpx, hpx, ui, width) {
  const u = (hpx / 240) * UI[ui || 'normal'];
  const sw = wpx / u, sh = hpx / u;
  const tb = [0, 5, sw, 7], pl = [0, 12, 60, sh - 21], pr = [sw - 60, 12, 60, sh - 22], sb = [0, sh - 4, sw - 60, 4];
  const p = dockEdge(side, fold, [0, 0, sw, sh], tb, pl, null, pr, null, sb, [sw - 60, sh - 10, 60, 10], G.WIDTHS[width || 'normal']);
  return page(`EEM dock ${stName}`, wpx, hpx, drawEden(sw, sh, u) + drawDock(p[0], p[1], p[2], p[3], u, lang, stName, fold, side));
}
/** The dock alone at its run-time size on a plain background (no Eden around it): the pictures
 *  of the docs and the site. u px per grid unit; the dock is as tall as Eden at UI size Normal makes
 *  it (the screen's 240 units less the toolbar's 12 and the status bar's 4) and Normal wide. */
const SOLO = { u: 4.5, margin: 16, bg: '#000000', h: 240 - 12 - 4 };
function soloDock(lang, stName, o) {
  const c = Object.assign({}, SOLO, o || {});
  const dw = G.WIDTHS.normal, dh = c.h, m = c.margin / c.u;
  const w = Math.round(dw * c.u + 2 * c.margin), h = Math.round(dh * c.u + 2 * c.margin);
  const body = `<div class="c" style="left:0;top:0;width:${w}px;height:${h}px;background:${c.bg}"></div>` + drawDock(m, m, dw, dh, c.u, lang, stName, false, 'left');
  return { html: page(`EEM panel ${stName}`, w, h, body), w, h };
}
/** The pictures the docs and the site use: [file stem, kind, state or dialog class]. -<lang> is
 *  appended; tools/shots.cjs copies them to docs/images/ and site/img/shots/. */
const SHOTS = [
  ['dock-invite', 'dock', 'invite'], ['dock-addresses', 'dock', 'addresses'], ['dock-host-card', 'dock', 'hostCard'],
  ['dock-work', 'dock', 'work'], ['dock-import', 'dock', 'import'], ['dock-merge', 'dock', 'merge'],
  ['dock-safety', 'dock', 'safety'], ['dock-people', 'dock', 'peoplePrefs'], ['dock-settings', 'dock', 'settings'],
  ['dock-keys', 'dock', 'keys'], ['dock-cmd', 'dock', 'cmd'], ['dock-addons', 'dock', 'addons'],
  ['dock-unsynced', 'dock', 'unsynced'], ['dock-report', 'dock', 'report'],
  ['eden-setup', 'dialog', 'RscDisplayEEMSetup'], ['main-menu-screen', 'dialog', 'RscDisplayEEMMain']
];
/** fn_mainPlace: moves the group [x0, y0, w, h] down under every rect it overlaps; [x, y, ok]. */
function mainPlace(x0, y0, w, h, rects, yMax, gap) {
  let cy = y0, hit = true, n = 0;
  while (hit && n < 40) {
    hit = false; n++;
    for (const r of rects) if (x0 < r[0] + r[2] && r[0] < x0 + w && cy < r[1] + r[3] && r[1] < cy + h) { cy = r[1] + r[3] + gap; hit = true; }
  }
  if (hit || cy + h > yMax) return [x0, y0, false];
  return [x0, cy, true];
}
/** Arma's main menu (RscDisplayMain) as modelled here, in px: [x, y, w, h, label]. An estimate of
 *  the game's layout (top bar 2..4 units, play drop-downs under it, profile and quit at the right). */
function mainMenuRects(wpx, hpx, ui) {
  const mu = 4 * (hpx / 240) * UI[ui || 'normal'];
  const cx = wpx / 2;
  return { mu, rects: [
    [0, 2 * mu, wpx, 2 * mu, 'top bar (1011)'],
    [cx - 25 * mu, 4 * mu, 10 * mu, 8 * mu, 'SP drop-down (1001, on hover)'],
    [cx - 15 * mu, 4 * mu, 10 * mu, 8 * mu, 'MP drop-down (1002, on hover)'],
    [wpx - 12 * mu, 2 * mu, 8 * mu, 2 * mu, 'Profile (1005)'],
    [wpx - 4 * mu, 2 * mu, 2 * mu, 2 * mu, 'P'],
    [wpx - 2 * mu, 2 * mu, 2 * mu, 2 * mu, 'Quit (106)'],
    [wpx - 22 * mu, hpx - 9 * mu, 20 * mu, 6 * mu, 'Info boxes (1030-1033)']
  ] };
}
/** The EEM group of fn_mainButton, placed against the modelled rects: [x, y, w, rowH, ok]. */
function mainMenuGroup(wpx, hpx, ui) {
  const { mu, rects } = mainMenuRects(wpx, hpx, ui);
  const rh = 1.5 * mu, gw = 12 * mu, gh = 3 * rh + 4;
  const top = rects[0][1] + rects[0][3] + 4;
  const game = rects.filter((r) => r !== rects[0]);
  const p = mainPlace(4, top, gw, gh, game, hpx - 4 * mu, 4);
  return { x: p[0], y: p[1], w: gw, rh, h: gh, ok: p[2], mu, rects };
}
/** Arma's main menu with the EEM group of fn_mainButton. */
function mainMenuScene(lang, wpx, hpx, ui) {
  const g = mainMenuGroup(wpx, hpx, ui);
  const P = G.P;
  const r = (x, y, w, h, bg, label, fg) => `<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${bg};color:${fg || '#ddd'};font:${0.45 * g.mu}px ${FONT};display:flex;align-items:center;justify-content:center;overflow:hidden">${esc(label || '')}</div>`;
  const out = [r(0, 0, wpx, hpx, 'radial-gradient(circle at 60% 40%,#4b5a63,#151a1d 70%)', '')];
  for (const [x, y, w, h, label] of g.rects) out.push(r(x, y, w, h, /bar/.test(label) ? 'rgba(0,0,0,0.75)' : /Quit/.test(label) ? 'rgba(160,40,40,0.8)' : 'rgba(255,255,255,0.08)', /bar/.test(label) ? '' : label));
  const labels = [tr(lang, 'mb.app'), tr(lang, 'mb.sessions'), tr(lang, 'es.off')];
  labels.forEach((t, i) => out.push(`<div class="c" style="left:${g.x}px;top:${g.y + i * (g.rh + 2)}px;width:${g.w}px;height:${g.rh}px;background:${rgbCss(P.bg0, 0.92)};color:${i === 0 ? P.fg0 : P.fg2};font:${0.7 * g.mu}px ${FONT};line-height:${g.rh}px;padding-left:${i === 0 ? 1.5 * g.mu : 0.4 * g.mu}px;white-space:nowrap;overflow:hidden">${i === 0 ? `<img src="${LOGO}" style="position:absolute;left:${0.3 * g.mu}px;top:${0.15 * g.rh}px;height:${0.7 * g.rh}px">` : ''}${esc(t)}</div>`));
  return page('EEM main menu', wpx, hpx, out.join(''));
}
/** What the SQF puts on a dialog at run time (onLoad / refresh), per dialog. */
function dialogRuntime(cls, lang) {
  const T = (k, ...a) => tr(lang, k, ...a);
  if (cls === 'RscDisplayEEMInput') return { text: { 313942: T('act.server.title'), 313943: T('act.server.hint'), 313944: 'wss://alice.trycloudflare.com' } };
  if (cls === 'RscDisplayEEMAbout') return { text: { 313954: T('about.version', require('./lib/modinfo.cjs').version()) } };
  if (cls === 'RscDisplayEEMMain') return {
    text: { 313990: T('main.st.on', 'ws://127.0.0.1:8091', 2), 314005: T('main.hint'), 314019: T('lang.label', T('lang.autoShort')) },
    lists: { 313991: ['Night ops - Bob - 2/8 - Malden', 'Training - Chloé - 5/8 - Stratis  [password]'], 313992: ['Altis', 'Malden 2035', 'Stratis', 'Tanoa', 'Livonia', 'Virtual Reality'] },
    sel: { 313991: 0 }
  };
  if (cls === 'RscDisplayEEMSetup') {
    const on = new Set([314179, 314185, 314188, 314193, 314197, 314201]);
    const segs = [314179, 314180, 314185, 314186, 314187, 314188, 314189, 314191, 314192, 314193, 314194, 314197, 314198, 314200, 314201];
    const P = G.P;
    const seg = {};
    for (const i of segs) seg[i] = on.has(i) ? { bg: P.hover, fg: P.fg0 } : { bg: P.bg2, fg: P.fg2 };
    return { text: { 314179: T('lang.autoShort'), 314180: (lang === 'fr' ? 'Français' : 'English') + '  »', 314191: T('dock.su.off'), 314192: T('dock.su.min', 2), 314193: T('dock.su.min', 5), 314194: T('dock.su.min', 10), 314195: T('dock.su.copyWhy', 'Alice'), 314183: 'Alice' }, seg };
  }
  return { text: {} };
}
/** A modal dialog of tools/gen_dock.cjs (DIALOGS) over a dimmed backdrop. */
function dialogScene(cls, lang, wpx, hpx, ui, backdrop, solo) {
  let u = (hpx / 240) * UI[ui || 'normal'];
  const d = G.DIALOGS.find((x) => x.cls === cls);
  const rt = dialogRuntime(cls, lang);
  let ox = wpx / 2 - (d.bw / 2) * u, oy = hpx / 2 - (d.bh / 2) * u;
  const P = G.P;
  const out = [backdrop || `<div class="c" style="left:0;top:0;width:${wpx}px;height:${hpx}px;background:linear-gradient(160deg,#5d6a4c,#6d7558)"></div>`,
    `<div class="c" style="left:0;top:0;width:${wpx}px;height:${hpx}px;background:${rgbCss(P.bg0, 0.6)}"></div>`];
  // solo: { u, margin, bg }: the dialog alone on a plain background, the page cut to its size.
  if (solo) {
    u = solo.u;
    ox = solo.margin; oy = solo.margin;
    wpx = Math.round(d.bw * u + 2 * solo.margin); hpx = Math.round(d.bh * u + 2 * solo.margin);
    out.length = 0;
    out.push(`<div class="c" style="left:0;top:0;width:${wpx}px;height:${hpx}px;background:${solo.bg}"></div>`);
  }
  for (const it of d.items) {
    const x = ox + it.x * u, y = oy + it.y * u, w = it.w * u, h = it.h * u;
    if (it.full) continue;
    if (it.logo) { out.push(`<img class="c" src="${LOGO}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">`); continue; }
    if (it.base === 'ctrlStaticBackground' || (it.fill && !it.text && it.base !== 'ctrlButton' && it.base !== 'ctrlStaticTitle')) { out.push(`<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${P[it.fill] || P.bg1}"></div>`); continue; }
    const f = (it.font || 3.96) * u;
    if (it.base === 'ctrlListbox') {
      const rows = (rt.lists || {})[it.idc] || [];
      const sel = (rt.sel || {})[it.idc];
      out.push(`<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${rgbCss(P.bg0, 0.9)};color:${P.fg1};font:${f * 0.8}px ${FONT};overflow:hidden">${rows.map((r, i) => `<div style="height:${f * 1.15}px;line-height:${f * 1.15}px;padding-left:${0.6 * u}px;white-space:nowrap;${i === sel ? `background:${rgbCss(P.signalDim, 0.85)};color:${P.ink}` : ''}">${esc(r)}</div>`).join('')}</div>`);
      continue;
    }
    if (it.base === 'ctrlEdit') {
      out.push(`<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${rgbCss(P.bg0, 0.95)};color:${P.fg0};font:${f * 0.8}px ${FONT};line-height:${h}px;padding-left:${0.6 * u}px;white-space:nowrap;overflow:hidden">${esc(rt.text[it.idc] || '')}</div>`);
      continue;
    }
    let t = it.text || '';
    if (S.en[t] !== undefined) t = tr(lang, t);
    if (rt.text[it.idc] !== undefined) t = rt.text[it.idc];
    const btn = it.base === 'ctrlButton';
    let lk = btn ? ({ sec: { bg: P.bg3, fg: P.fg0 }, pri: { bg: P.signal, fg: P.ink } }[it.kind] || { bg: P.bg3, fg: P.fg0 }) : { bg: it.fill ? P[it.fill] : 'transparent', fg: P[it.ink] || P.fg1 };
    if (rt.seg && rt.seg[it.idc]) lk = rt.seg[it.idc];
    const multi = /0x10/.test(String(it.style || ''));
    out.push(`<div class="c" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${lk.bg};color:${lk.fg};font:${f * 0.8}px ${FONT};line-height:${multi ? f * 1.05 : h}px;${btn ? `text-align:center;border-radius:${0.6 * u}px;` : `padding-left:${0.6 * u}px;`}white-space:${multi ? 'normal' : 'nowrap'};overflow:hidden">${esc(t)}</div>`);
  }
  const html = page('EEM ' + cls, wpx, hpx, out.join(''));
  return solo ? { html, w: wpx, h: hpx } : html;
}
const creditsScene = (lang, wpx, hpx, ui) => dialogScene('RscDisplayEEMAbout', lang, wpx, hpx, ui);

function shots(edge) {
  const out = path.join(OUT, 'shots');
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(out)) if (/\.(png|html)$/.test(f)) fs.unlinkSync(path.join(out, f));
  let n = 0;
  for (const [stem, kind, what] of SHOTS) for (const lang of ['en', 'fr']) {
    const r = kind === 'dock' ? soloDock(lang, what) : dialogScene(what, lang, 1920, 1080, 'normal', null, SOLO);
    const hp = path.join(out, `${stem}-${lang}.html`);
    fs.writeFileSync(hp, r.html);
    if (!edge) continue;
    execFileSync(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${r.w},${r.h}`,
      `--screenshot=${path.join(out, stem + '-' + lang + '.png')}`, 'file:///' + hp.replace(/\\/g, '/')], { stdio: 'ignore' });
    n++;
  }
  console.log(`dock_preview: ${n} pictures (the panel alone) in ${path.relative(ROOT, out)}`);
}
const findEdge = () => [String.raw`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`, String.raw`C:\Program Files\Microsoft\Edge\Application\msedge.exe`].find((p) => fs.existsSync(p));
function main() {
  if (process.argv.includes('--shots')) {
    const edge = findEdge();
    if (!edge) { console.error('dock_preview: Microsoft Edge not found, HTML only'); }
    shots(process.argv.includes('--html') ? null : edge);
    if (!edge && !process.argv.includes('--html')) process.exit(1);
    return;
  }
  // The EEM group never covers a game control of the modelled main menu, at any size or UI size.
  const clash = [];
  for (const [w, h] of SIZES.concat([[1280, 1024], [2560, 1080]])) for (const ui of Object.keys(UI)) {
    const g = mainMenuGroup(w, h, ui);
    const hits = g.rects.slice(1).filter((r) => g.x < r[0] + r[2] && r[0] < g.x + g.w && g.y < r[1] + r[3] && r[1] < g.y + g.h);
    if (!g.ok || hits.length) clash.push(`${w}x${h} ${ui}: ok=${g.ok} over ${hits.map((r) => r[4]).join(', ')}`);
  }
  if (clash.length) { console.error('dock_preview: the EEM main-menu group covers a game control: ' + clash.join('; ')); process.exit(1); }
  if (mainPlace(4, 40, 100, 60, [[0, 0, 400, 1000]], 1000, 4)[2]) { console.error('dock_preview: self-check: a group under a full-height control was placed'); process.exit(1); }
  console.log('dock_preview: main-menu group clear of the game controls at 5 sizes x 3 UI sizes');
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (/\.(png|html)$/.test(f)) fs.unlinkSync(path.join(OUT, f));
  const jobs = [];
  const STATES = ['offline', 'hostLan', 'hostTunnel', 'member', 'work', 'merge', 'safety', 'people', 'help', 'settings', 'addons', 'addonsMember', 'addonsEmpty', 'unsynced', 'unsyncedEmpty', 'report', 'reportBusy', 'reportDone', 'reportError', 'confirm', 'world', 'missionChanged'];
  for (const [w, h] of SIZES) {
    for (const lang of ['en', 'fr']) {
      for (const st of STATES) jobs.push([`dock_${st}_${lang}_${w}x${h}`, dockScene(lang, st, false, 'left', w, h), w, h]);
      jobs.push([`dock_folded_${lang}_${w}x${h}`, dockScene(lang, 'folded', true, 'left', w, h), w, h]);
      jobs.push([`mainmenu_${lang}_${w}x${h}`, mainMenuScene(lang, w, h), w, h]);
      for (const [n, c] of [['credits', 'RscDisplayEEMAbout'], ['eemscreen', 'RscDisplayEEMMain'], ['prompt', 'RscDisplayEEMInput'], ['setup', 'RscDisplayEEMSetup']]) jobs.push([`${n}_${lang}_${w}x${h}`, dialogScene(c, lang, w, h), w, h]);
    }
  }
  for (const ui of ['small', 'large']) for (const lang of ['en', 'fr']) jobs.push([`dock_hostLan_${lang}_1920x1080_ui-${ui}`, dockScene(lang, 'hostLan', false, 'left', 1920, 1080, ui), 1920, 1080]);
  for (const ui of ['small', 'large']) jobs.push([`dock_merge_fr_1920x1080_ui-${ui}`, dockScene('fr', 'merge', false, 'left', 1920, 1080, ui), 1920, 1080]);
  for (const ui of ['small', 'large']) for (const lang of ['en', 'fr']) {
    jobs.push([`mainmenu_${lang}_1920x1080_ui-${ui}`, mainMenuScene(lang, 1920, 1080, ui), 1920, 1080]);
    for (const [n, c] of [['credits', 'RscDisplayEEMAbout'], ['eemscreen', 'RscDisplayEEMMain'], ['prompt', 'RscDisplayEEMInput'], ['setup', 'RscDisplayEEMSetup']]) jobs.push([`${n}_${lang}_1920x1080_ui-${ui}`, dialogScene(c, lang, 1920, 1080, ui), 1920, 1080]);
  }
  for (const [w, h] of SIZES) for (const lang of ['en', 'fr']) jobs.push([`setup_${lang}_${w}x${h}_ui-large`, dialogScene('RscDisplayEEMSetup', lang, w, h, 'large'), w, h]);
  for (const wd of ['compact', 'wide']) jobs.push([`dock_work_en_1920x1080_${wd}`, dockScene('en', 'work', false, 'left', 1920, 1080, 'normal', wd), 1920, 1080]);
  jobs.push(['dock_hostLan_en_1920x1080_right', dockScene('en', 'hostLan', false, 'right', 1920, 1080), 1920, 1080]);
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
