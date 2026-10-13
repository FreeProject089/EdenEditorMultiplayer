// Consistency check between the EEM window (addon/config.cpp RscDisplayEEM), the
// SQF that drives it, and the HTML panel it hosts.
//
//   node tools/check_dialog.cjs              check the repository
//   node tools/check_dialog.cjs --selftest   prove the check can FAIL (see below)
//
// The window is now three layers (native chrome, native fallback, a web panel),
// and each has its own way of "renders and does nothing". One invariant per way:
//
//  1. Every `displayCtrl <idc>` in the dialog SQF exists in config.cpp. A
//     displayCtrl on a missing id returns null and the handler is silently never
//     attached: a button that renders and does nothing.
//
//  2. Every RscButton has a ButtonClick handler that is ATTACHED in fn_menuWire.
//     Merely mentioning the idc is not wiring it. The previous version of this
//     check accepted `displayCtrl 74` anywhere, and fn_menuLocalize also says
//     `displayCtrl 74` (to set the label), so deleting the real handler still
//     passed. The variable that holds the control must be the target of a
//     ctrlAddEventHandler ["ButtonClick", ...].
//
//  3. Two paths, and every control belongs to exactly one. The WEB path is the
//     backdrop (idc 9) and the web control: the page owns the whole chrome, so
//     NOTHING native may be visible with it. Everything else is the FALLBACK
//     group (native card: frame, header, LED, Close, fallback text and buttons).
//     The group is read out of fn_menuOnLoad (the list it hides) and must equal
//     the list fn_panelFallback shows, and the fallback must hide the web
//     control. Otherwise a native header draws over the page (the duplicated
//     header report) or the fallback text over the panel.
//
//  4. Every name the page calls (act/EEMP.call/B.call in addon/ui-src/app.js) is
//     a `case` in fn_panelCall.sqf. A page button whose name has no case is
//     answered "unknown-method": the same defect one layer up, and invisible
//     until somebody clicks it.
//
//  5. Every EEM_fnc_<x> used by the dialog SQF is declared in CfgFunctions, and
//     every idc AT13 (the autotest contract) expects exists.
//
// `--selftest` mutates the sources IN MEMORY and asserts that the check fails
// for each: a dead native button, a page name with no SQF case, a fallback that
// does not hide the web control, a missing idc. A checker that has never been
// seen failing is a checker nobody can believe (AGENTS 4.14).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** Blank out // comments and /* *\/ comments so a comment cannot satisfy a check. */
function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '').replace(/([^:"'])\/\/[^\n]*/g, '$1');
}

function loadSources() {
  const fnDir = path.join(ROOT, 'addon', 'functions');
  const sqfNames = fs.readdirSync(fnDir).filter((f) => /^fn_(menu|panel)\w*\.sqf$/.test(f) || f === 'fn_openWebUi.sqf');
  const sqf = {};
  for (const f of sqfNames) sqf[f] = fs.readFileSync(path.join(fnDir, f), 'utf8');
  return {
    cfg: read('addon/config.cpp'),
    sqf,
    app: read('addon/ui-src/app.js'),
    autotest: read('addon/functions/fn_autotest.sqf')
  };
}

/** Everything the check reports, as an array of strings (empty = clean). */
function check(src) {
  const problems = [];
  const info = [];
  const cfg = src.cfg;
  const start = cfg.indexOf('class RscDisplayEEM');
  if (start < 0) return { problems: ['RscDisplayEEM not found in config.cpp'], info };
  const dlg = cfg.slice(start);

  // ---- controls: every class with an idc, and its base
  const classes = [];
  const reClass = /class\s+(\w+)\s*(?::\s*(\w+))?\s*\{/g;
  let m;
  while ((m = reClass.exec(dlg)) !== null) {
    let depth = 0;
    let j = dlg.indexOf('{', m.index);
    const open = j;
    for (;;) {
      if (dlg[j] === '{') depth += 1;
      else if (dlg[j] === '}') { depth -= 1; if (depth === 0) break; }
      j += 1;
    }
    const body = dlg.slice(open, j);
    // Direct properties only: `Controls` and the display itself CONTAIN the idcs
    // of their children and must not be read as owning the first one.
    let direct = body.slice(1);
    for (let k = 0; k < 6; k++) direct = direct.replace(/\{[^{}]*\}/g, '');
    const id = /\bidc\s*=\s*(\d+)\s*;/.exec(direct);
    if (id) classes.push({ name: m[1], base: m[2] || '', idc: Number(id[1]), body: direct });
  }
  const idcs = new Set(classes.map((c) => c.idc));
  const buttons = classes.filter((c) => c.base === 'RscButton').map((c) => c.idc);
  const web = classes.filter((c) => /\btype\s*=\s*106\s*;/.test(c.body)).map((c) => c.idc);
  if (web.length !== 1) problems.push(`expected exactly one CT_WEBBROWSER (type 106) control, found ${web.length}`);

  const dialogSqf = Object.values(src.sqf).join('\n');
  const dialogSqfClean = stripComments(dialogSqf);

  // ---- 1. displayCtrl targets exist
  for (const d of dialogSqfClean.matchAll(/displayCtrl\s+(\d+)/g)) {
    if (!idcs.has(Number(d[1]))) problems.push(`SQF references idc ${d[1]} which config.cpp does NOT define -> that control stays null and its handler is never attached`);
  }

  // fn_menuLocalize addresses controls through [idc, "key"] pairs, not displayCtrl N.
  const locSrc = stripComments(src.sqf['fn_menuLocalize.sqf'] || '');
  for (const d of locSrc.matchAll(/\[\s*(\d+)\s*,\s*"/g)) {
    if (!idcs.has(Number(d[1]))) problems.push(`SQF references idc ${d[1]} which config.cpp does NOT define -> that control stays null and its label is never set`);
  }

  // ---- 2. every button has an attached ButtonClick handler in fn_menuWire
  const wire = stripComments(src.sqf['fn_menuWire.sqf'] || '');
  if (!wire) problems.push('fn_menuWire.sqf is missing');
  const wired = new Set();
  for (const a of wire.matchAll(/(_\w+)\s*=\s*_d\s+displayCtrl\s+(\d+)\s*;/g)) {
    const v = a[1].replace(/[$]/g, '\\$');
    if (new RegExp(`${v}\\s+ctrlAddEventHandler\\s*\\[\\s*"ButtonClick"`).test(wire)) wired.add(Number(a[2]));
  }
  for (const id of buttons) {
    if (!wired.has(id)) problems.push(`config.cpp declares a button on idc ${id} with no ButtonClick handler attached in fn_menuWire.sqf -> a dead button`);
  }
  for (const id of wired) {
    if (!buttons.includes(id)) problems.push(`fn_menuWire.sqf attaches a ButtonClick to idc ${id}, which is not an RscButton in config.cpp`);
  }
  info.push(`buttons: ${buttons.sort((a, b) => a - b).join(', ')}  wired: ${[...wired].sort((a, b) => a - b).join(', ')}`);

  // ---- 3. ownership: chrome / web / fallback
  const BACKDROP = [8, 9];   // 8 = the full-screen mouse catcher, 9 = the dim
  const onload = stripComments(src.sqf['fn_menuOnLoad.sqf'] || '');
  const hideList = (/forEach\s*\[([\d,\s]+)\]/.exec(onload) || [, ''])[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  const fbSrc = stripComments(src.sqf['fn_panelFallback.sqf'] || '');
  const shown = new Set();
  // the fallback shows its group as a forEach list, like fn_menuOnLoad hides it
  for (const l of (/forEach\s*\[([\d,\s]+)\]/.exec(fbSrc) || [, ''])[1].split(',').map((q) => q.trim()).filter(Boolean)) {
    if (/ctrlShow\s+true/.test(fbSrc)) shown.add(Number(l));
  }
  // fn_panelFallback assigns each control to a variable, then shows it
  for (const a of fbSrc.matchAll(/(_\w+)\s*=\s*_d\s+displayCtrl\s+(\d+)\s*;/g)) {
    const v = a[1];
    if (new RegExp(`${v}\\s+ctrlShow\\s+true`).test(fbSrc)) shown.add(Number(a[2]));
    if (web.includes(Number(a[2])) && new RegExp(`${v}\\s+ctrlShow\\s+false`).test(fbSrc)) shown.add(-Number(a[2]));
  }
  const owned = new Map();
  for (const id of BACKDROP) owned.set(id, (owned.get(id) || 0) + 1);
  for (const id of web) owned.set(id, (owned.get(id) || 0) + 1);
  for (const id of hideList) owned.set(id, (owned.get(id) || 0) + 1);
  for (const [id, n] of owned) if (n > 1) problems.push(`idc ${id} is claimed ${n} times (backdrop / web / fallback) -> ownership is ambiguous`);
  for (const id of idcs) {
    if (!owned.has(id)) problems.push(`config.cpp defines idc ${id} that is backdrop, web nor fallback -> it is visible in the web path, next to the page's own header`);
  }
  for (const id of owned.keys()) if (!idcs.has(id)) problems.push(`ownership names idc ${id} which config.cpp does NOT define`);
  if (hideList.length === 0) problems.push('fn_menuOnLoad hides no fallback controls -> the fallback text would draw over the panel from the first frame');
  for (const id of hideList) {
    if (!shown.has(id)) problems.push(`fn_menuOnLoad hides idc ${id} but fn_panelFallback never shows it -> that control is unreachable`);
  }
  for (const id of web) {
    if (!shown.has(-id)) problems.push(`fn_panelFallback does not hide the web control (idc ${id}) -> fallback and panel would overlap`);
  }
  info.push(`ownership: ${idcs.size} idc = ${BACKDROP.length} backdrop + ${web.length} web + ${hideList.length} fallback`);

  // ---- 4. the page's vocabulary exists in SQF
  const pageNames = new Set();
  for (const a of src.app.matchAll(/\b(?:act|run|B\.call|EEMP\.call)\(\s*'([A-Za-z]+)'/g)) pageNames.add(a[1]);
  if (/\bB\.query\(/.test(src.app)) pageNames.add('query');
  const callSrc = stripComments(src.sqf['fn_panelCall.sqf'] || '');
  const cases = new Set([...callSrc.matchAll(/case\s+"([A-Za-z]+)"\s*:/g)].map((x) => x[1]));
  for (const n of pageNames) {
    if (!cases.has(n)) problems.push(`app.js calls '${n}' but fn_panelCall.sqf has no case for it -> that button is answered "unknown-method"`);
  }
  for (const n of cases) {
    if (!pageNames.has(n) && !['ping'].includes(n)) problems.push(`fn_panelCall.sqf handles "${n}" but nothing in app.js calls it -> dead handler (remove it or wire it)`);
  }
  info.push(`page vocabulary: ${pageNames.size} names, ${cases.size} SQF cases`);

  // ---- 5. functions declared, AT13 contract, config escapes
  const declared = new Set();
  for (const d of cfg.matchAll(/class\s+(\w+)\s*\{\s*(?:preInit\s*=\s*1;\s*)?\}\s*;/g)) declared.add(d[1]);
  for (const d of dialogSqfClean.matchAll(/EEM_fnc_(\w+)/g)) {
    if (!declared.has(d[1])) problems.push(`SQF calls EEM_fnc_${d[1]} which is not declared in CfgFunctions`);
  }
  const want = (/private _want = \[([\d,\s]+)\]/.exec(src.autotest) || [, ''])[1].split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  for (const id of want) if (!idcs.has(id)) problems.push(`AT13 (fn_autotest.sqf) expects idc ${id}, which config.cpp does not define`);
  for (const e of cfg.matchAll(/".*\\".*/g)) problems.push('config.cpp line has a \\" escape (breaks addon load): ' + e[0].trim().slice(0, 80));
  if (!/onUnload\s*=\s*"[^"]*EEM_menuInitialised[^"]*EEM_fnc_menuScene/.test(dlg)) {
    problems.push('RscDisplayEEM onUnload must clear EEM_menuInitialised AND restore the Eden scene (menuScene [false])');
  }
  // The backdrop must cover the WHOLE screen on any aspect ratio (safeZoneXAbs /
  // safeZoneWAbs, not the safe zone) and be near-opaque, so Eden's toolbar and
  // asset browser do not compete with the page.
  const dim = classes.find((c) => c.idc === 9);
  if (!dim || !/\bx\s*=\s*safeZoneXAbs/.test(dim.body) || !/\bw\s*=\s*safeZoneWAbs/.test(dim.body)) {
    problems.push('the backdrop (idc 9) is missing or does not use safeZoneXAbs/safeZoneWAbs -> it does not cover an ultrawide screen and the window is not visibly modal');
  } else {
    const a = /colorBackground\[\]\s*=\s*\{[^}]*,\s*([0-9.]+)\s*\}/.exec(dlg.slice(dlg.indexOf('class EEM_Dim')));
    if (!a || Number(a[1]) < 0.85) problems.push('the backdrop (idc 9) alpha is below 0.85 -> Eden shows through and the window does not read as modal');
  }
  const webCls = classes.find((c) => web.includes(c.idc));
  if (webCls && !(/\bx\s*=\s*safeZoneX\b/.test(webCls.body) && /\bw\s*=\s*safeZoneW\b/.test(webCls.body))) {
    problems.push('the web control does not use safeZone expressions for x/w -> it is not centred on every aspect ratio');
  }
  // ---- 6. the mouse belongs to the panel (a double click used to open Eden's "add unit" menu)
  const catcher = classes.find((c) => c.idc === 8);
  if (!catcher || catcher.base !== 'RscButton' || !/\bx\s*=\s*safeZoneXAbs/.test(catcher.body) || !/\bw\s*=\s*safeZoneWAbs/.test(catcher.body)) {
    problems.push('the mouse catcher (idc 8) is missing, is not an RscButton or does not cover the whole screen -> clicks outside the page reach Eden');
  }
  const wireSrc = stripComments(src.sqf['fn_menuWire.sqf'] || '');
  for (const ev of ['MouseButtonDblClick', 'MouseZChanged']) {
    if (!new RegExp('_b8\\s+ctrlAddEventHandler\\s*\\[\\s*"' + ev + '"').test(wireSrc)) problems.push('fn_menuWire.sqf does not attach ' + ev + ' to the mouse catcher (idc 8) -> that mouse event is not consumed');
  }
  const initSrc = stripComments(src.sqf['fn_panelInit.sqf'] || '');
  for (const ev of ['MouseButtonDown', 'MouseButtonUp', 'MouseButtonDblClick', 'MouseZChanged']) {
    if (!new RegExp('_d\\s+displayAddEventHandler\\s*\\[\\s*"' + ev + '"\\s*,\\s*\\{\\s*true\\s*\\}').test(initSrc)) problems.push('fn_panelInit.sqf does not make the display swallow ' + ev + ' -> Eden may receive it');
  }
  if (!/_ctrl\s+ctrlAddEventHandler\s*\[\s*"MouseZChanged"[^;]*?EEM_fnc_panelWheel/s.test(initSrc)) problems.push('the web control does not forward the wheel to the page (MouseZChanged -> EEM_fnc_panelWheel) -> the page may not scroll');
  if (!/window\.EEM_wheel\s*=/.test(src.app)) problems.push('app.js defines no window.EEM_wheel -> fn_panelWheel calls nothing');
  info.push(`dialog: ${idcs.size} idc defined, ${buttons.length} buttons, ${Object.keys(src.sqf).length} SQF files scanned`);
  return { problems, info };
}

function run() {
  const src = loadSources();
  const { problems, info } = check(src);
  for (const line of info) console.log(line);
  for (const p of problems) console.error(p);
  console.log(problems.length === 0 ? 'DIALOG OK' : `DIALOG PROBLEMS: ${problems.length}`);
  return problems.length === 0 ? 0 : 1;
}

function selftest() {
  const base = loadSources();
  const clean = check(base);
  if (clean.problems.length) {
    console.error('selftest: the repository itself is not clean, fix that first:\n  ' + clean.problems.join('\n  '));
    return 1;
  }
  const clone = () => ({ cfg: base.cfg, sqf: Object.assign({}, base.sqf), app: base.app, autotest: base.autotest });
  const cases = [
    ['a native button with no handler', (s) => { s.sqf['fn_menuWire.sqf'] = s.sqf['fn_menuWire.sqf'].replace(/_b95 ctrlAddEventHandler \["ButtonClick"[^\n]*\n/, ''); }, /idc 95 with no ButtonClick/],
    ['a handler that only mentions the idc in the label list', (s) => { s.sqf['fn_menuWire.sqf'] = s.sqf['fn_menuWire.sqf'].replace(/_b74 ctrlAddEventHandler \["ButtonClick"[^\n]*\n/, ''); }, /idc 74 with no ButtonClick/],
    ['a page name with no SQF case', (s) => { s.app = s.app + "\nact('doesNotExist', []);\n"; }, /doesNotExist.*unknown-method/],
    ['a dead SQF handler', (s) => { s.sqf['fn_panelCall.sqf'] = s.sqf['fn_panelCall.sqf'].replace('case "verify": {', 'case "neverCalled": {'); }, /never called|nothing in app.js calls it|no case/],
    ['a fallback that leaves the web control visible', (s) => { s.sqf['fn_panelFallback.sqf'] = s.sqf['fn_panelFallback.sqf'].replace('_web ctrlShow false;', ''); }, /does not hide the web control/],
    ['a fallback control that is never shown', (s) => { s.sqf['fn_panelFallback.sqf'] = s.sqf['fn_panelFallback.sqf'].replace('19, 74, 95', '19, 95'); }, /never shows it/],
    ['a native control left visible in the web path', (s) => { s.sqf['fn_menuOnLoad.sqf'] = s.sqf['fn_menuOnLoad.sqf'].replace('19, 74, 95', '19, 95'); }, /idc 74 that is backdrop, web nor fallback/],
    ['a backdrop that stops covering the screen', (s) => { s.cfg = s.cfg.replace('x = safeZoneXAbs - 0.2;', 'x = 0.1;'); }, /backdrop \(idc 9\)/],
    ['a see-through backdrop', (s) => { s.cfg = s.cfg.replace('{0.071, 0.078, 0.059, 1}', '{0.071, 0.078, 0.059, 0.4}'); }, /alpha is below/],
    ['an idc referenced in SQF that config lacks', (s) => { s.sqf['fn_menuLocalize.sqf'] = s.sqf['fn_menuLocalize.sqf'].replace('[74, "action.close"]', '[75, "action.close"]'); }, /idc 75 which config.cpp does NOT define/],
    ['a control nobody owns', (s) => { s.cfg = s.cfg.replace('class EEM_Accent : RscText {\n            idc = 19;', 'class EEM_Accent : RscText {\n            idc = 19;\n        };\n        class EEM_Stray : RscText {\n            idc = 33;'); }, /idc 33 that is backdrop, web nor fallback/],
    ['a mouse catcher with no double-click handler', (s) => { s.sqf['fn_menuWire.sqf'] = s.sqf['fn_menuWire.sqf'].replace(/_b8 ctrlAddEventHandler \["MouseButtonDblClick"[^\n]*\n/, ''); }, /does not attach MouseButtonDblClick/],
    ['a display that lets the double click through', (s) => { s.sqf['fn_panelInit.sqf'] = s.sqf['fn_panelInit.sqf'].replace(/_d displayAddEventHandler \["MouseButtonDblClick"[^\n]*\n/, ''); }, /swallow MouseButtonDblClick/],
    ['no wheel forwarding to the page', (s) => { s.sqf['fn_panelInit.sqf'] = s.sqf['fn_panelInit.sqf'].replace('EEM_fnc_panelWheel', 'EEM_fnc_nothing'); }, /does not forward the wheel/],
    ['a panel without the scene restore on unload', (s) => { s.cfg = s.cfg.replace('[false] call EEM_fnc_menuScene;', ''); }, /onUnload must clear/]
  ];
  let bad = 0;
  for (const [label, mutate, expect] of cases) {
    const s = clone();
    mutate(s);
    const r = check(s);
    const hit = r.problems.some((p) => expect.test(p));
    console.log(`${hit ? '  ok  ' : '  FAIL'} the check fails for: ${label}${hit ? '' : '   (got: ' + (r.problems.join(' | ') || 'no problem reported') + ')'}`);
    if (!hit) bad += 1;
  }
  console.log(bad === 0 ? `selftest: ${cases.length} mutations all detected` : `selftest: ${bad} mutation(s) NOT detected`);
  return bad === 0 ? 0 : 1;
}

process.exit(process.argv.includes('--selftest') ? selftest() : run());
