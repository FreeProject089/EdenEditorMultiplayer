// Consistency check of the native Eden UI (dock, toolbar, EEM menu, prompt, credits and the
// main-menu screen, all generated into addon/config.cpp by tools/gen_dock.cjs) against the SQF
// that drives them. The failure it guards against is a button that renders and does nothing
// (AGENTS.md §4.14).
//
//   node tools/check_dialog.cjs              check the repository
//   node tools/check_dialog.cjs --selftest   mutate the sources in memory and prove each check fails
//
// Invariants:
//  1. Every button and menu entry has an action ['<id>'] call EEM_fnc_dockAct; and every id is a
//     case of fn_dockAct.sqf.
//  2. Every case is reachable: a control, a menu entry, a command-line word or a prompt answer.
//  3. Every class named in an items[] exists and is reachable from EEM_Top.
//  4. Every idc the SQF addresses exists, and no idc is defined twice.
//  5. Every EEM_fnc_<x> used by the dock SQF is declared in CfgFunctions and has a file.
//  6. The dock is a controls group of display 313 with a click shield, not a modal display; the
//     shield stretches with the dock and every idc of the run-time layout (fn_dockGeom) exists.
//  7. No web panel left; prompt dialog complete; presence setting wired end to end.
//  8. "Report a problem": entry points, extension commands, crash offer.
//  9. The main-menu screen: its display, onLoad / onUnload, and fn_mainOpen creating it.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// Line comments go first: a line comment can hold "/*" (fn_compatReviewed.sqf: "addons/*/addon.json"),
// which would otherwise open a block comment that runs into the next file's "*/".
function stripComments(s) {
  return s.replace(/^[ \t]*\/\/.*$/gm, '').replace(/([^:"'])\/\/[^\n]*/g, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
}

function loadSources() {
  const fnDir = path.join(ROOT, 'addon', 'functions');
  const atDir = path.join(fnDir, 'at');
  const files = fs.readdirSync(fnDir).filter((f) => f.endsWith('.sqf'));
  const atFiles = fs.readdirSync(atDir).filter((f) => f.endsWith('.sqf'));
  const sqf = {};
  for (const f of files) sqf[f] = fs.readFileSync(path.join(fnDir, f), 'utf8');
  for (const f of atFiles) sqf[f] = fs.readFileSync(path.join(atDir, f), 'utf8');
  files.push(...atFiles);
  return {
    cfg: read('addon/config.cpp'),
    sqf,
    files,
    init: read('addon/scripts/init3DEN.sqf'),
    ext: read('extension/eem_extension.cpp')
  };
}

/** All classes of the config with their direct properties: [{name, base, props, depth, parent}] */
function parseClasses(text) {
  const out = [];
  const re = /class\s+(\w+)\s*(?::\s*(\w+))?\s*\{/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let depth = 0;
    let j = text.indexOf('{', m.index);
    const open = j;
    for (;;) {
      if (j >= text.length) break;
      if (text[j] === '{') depth += 1;
      else if (text[j] === '}') { depth -= 1; if (depth === 0) break; }
      j += 1;
    }
    const body = text.slice(open + 1, j);
    let direct = body;
    for (let k = 0; k < 8; k++) direct = direct.replace(/\{[^{}]*\}/g, '');
    out.push({ name: m[1], base: m[2] || '', body, direct, at: m.index });
  }
  return out;
}

// The ids fn_dockAct really dispatches: the case labels of `switch (_id) do { ... }` at its own
// depth. A plain regex over the file also counts the labels of a nested switch, which is how
// safetySel and safetyKeep once sat inside confirmYes's inner switch, looked handled here, and
// fell to that switch's default when clicked.
function topLevelCases(act) {
  const out = new Set();
  const m = /switch\s*\(\s*_id\s*\)\s*do\s*\{/.exec(act);
  if (!m) return out;
  let depth = 0;
  let i = m.index + m[0].length - 1;
  for (; i < act.length; i++) {
    const ch = act[i];
    if (ch === '"' || ch === "'") {
      // SQF doubles the quote to escape it, so a plain scan to the next quote is enough.
      const end = act.indexOf(ch, i + 1);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') { depth -= 1; if (depth === 0) break; }
    else if (depth === 1 && ch === 'c') {
      const r = /^case\s+"(\w+)"\s*:/.exec(act.slice(i, i + 80));
      if (r && !/\w/.test(act[i - 1] || '')) out.add(r[1]);
    }
  }
  return out;
}

function check(src) {
  const problems = [];
  const info = [];
  const cfg = src.cfg;
  const bi = cfg.indexOf('// <<EEM-UI-BEGIN');
  const ei = cfg.indexOf('// EEM-UI-END>>');
  if (bi < 0 || ei < 0) return { problems: ['the generated UI block markers are missing from config.cpp'], info };
  const ui = cfg.slice(bi, ei);
  const classes = parseClasses(ui);
  const prop = (c, k) => { const r = new RegExp('\\b' + k + '\\s*=\\s*("(?:[^"]|"")*"|[^;]+);').exec(c.direct); return r ? r[1].trim() : null; };

  // controls with an idc (menu entries have none)
  const withIdc = classes.filter((c) => /\bidc\s*=\s*\d+\s*;/.test(c.direct));
  const idcOf = (c) => Number(/\bidc\s*=\s*(\d+)\s*;/.exec(c.direct)[1]);
  const seen = new Map();
  for (const c of withIdc) {
    const id = idcOf(c);
    if (seen.has(id)) problems.push(`idc ${id} is defined twice (${seen.get(id)} and ${c.name}) -> displayCtrl returns only one of them`);
    else seen.set(id, c.name);
  }
  const idcs = new Set(seen.keys());

  // 1. buttons and menu entries have a dockAct action
  const used = new Map(); // id -> where
  const buttons = withIdc.filter((c) => /^ctrlButton(Toolbar)?$/.test(c.base));
  const actionId = (c) => {
    const a = prop(c, 'action');
    if (!a) return { none: true };
    // ['id'] or ['id', 'arg'] (the language menu passes the language code).
    const r = /\['(\w+)'(?:\s*,\s*'[\w-]*')?\]\s*call\s+EEM_fnc_dockAct\s*;/.exec(a);
    return r ? { id: r[1] } : { raw: a };
  };
  for (const c of buttons) {
    const a = actionId(c);
    const isCancel = c.name === 'EEM_PCancel' || c.name === 'EEM_AClose' || c.name === 'EEM_POk';
    if (a.none) problems.push(`button ${c.name} (idc ${idcOf(c)}) has no action -> a dead button`);
    else if (a.raw) {
      if (!isCancel) problems.push(`button ${c.name} action is not  ['<id>'] call EEM_fnc_dockAct;  -> ${a.raw.slice(0, 60)}`);
      else if (c.name === 'EEM_POk' && !/EEM_fnc_dockPromptOk/.test(a.raw)) problems.push('the prompt OK button does not call EEM_fnc_dockPromptOk');
    } else used.set(a.id, (used.get(a.id) || []).concat(c.name));
  }
  // lists: onLBSelChanged in the same form, when a list has one
  for (const c of withIdc.filter((x) => x.base === 'ctrlListbox')) {
    const a = prop(c, 'onLBSelChanged');
    const r = a && /\['(\w+)'\]\s*call\s+EEM_fnc_dockAct\s*;/.exec(a);
    if (a && !r) problems.push(`list ${c.name} onLBSelChanged is not  ['<id>'] call EEM_fnc_dockAct;`);
    if (r) used.set(r[1], (used.get(r[1]) || []).concat(c.name));
  }
  // checkboxes: onCheckedChanged in the same form
  for (const c of withIdc.filter((x) => x.base === 'ctrlCheckbox')) {
    const a = prop(c, 'onCheckedChanged');
    const r = a && /\['(\w+)'(?:\s*,\s*'[\w-]*')?\]\s*call\s+EEM_fnc_dockAct\s*;/.exec(a);
    if (!r) problems.push(`checkbox ${c.name} (idc ${idcOf(c)}) has no onCheckedChanged  ['<id>'] call EEM_fnc_dockAct;  -> a dead box`);
    else used.set(r[1], (used.get(r[1]) || []).concat(c.name));
  }
  // menu entries
  const menuStart = ui.indexOf('class MenuStrip');
  let menuBlock = '';
  if (menuStart >= 0) {
    let depth = 0;
    let j = ui.indexOf('{', menuStart);
    const open = j;
    for (; j < ui.length; j++) {
      if (ui[j] === '{') depth += 1;
      else if (ui[j] === '}') { depth -= 1; if (depth === 0) break; }
    }
    menuBlock = ui.slice(open + 1, j);
  }
  const menuClasses = parseClasses(menuBlock).filter((c) => c.name !== 'Items');
  const menuByName = new Map(menuClasses.map((c) => [c.name, c]));
  const leafEntries = menuClasses.filter((c) => !/items\[\]/.test(c.body));
  for (const c of leafEntries) {
    const a = actionId(c);
    if (a.none) problems.push(`menu entry ${c.name} has no action -> clicking it does nothing`);
    else if (a.raw) problems.push(`menu entry ${c.name} action is not  ['<id>'] call EEM_fnc_dockAct;`);
    else used.set(a.id, (used.get(a.id) || []).concat(c.name));
  }
  // 3. menu structure
  const reach = new Set();
  const walk = (name, depth) => {
    if (depth > 4) return;
    if (name === 'Separator') return; // Eden's own item, inherited from its menu strip
    const c = menuByName.get(name);
    if (!c) { problems.push(`the menu lists "${name}" but no such class exists under Items -> the whole config fails to load`); return; }
    reach.add(name);
    const it = /items\[\]\s*=\s*\{([^}]*)\}/.exec(c.body);
    if (it) for (const n of it[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean)) walk(n, depth + 1);
  };
  if (!menuByName.has('EEM_Top')) problems.push('class EEM_Top is missing from the menu');
  else walk('EEM_Top', 0);
  for (const c of menuClasses) if (c.name !== 'EEM_Top' && !reach.has(c.name)) problems.push(`menu class ${c.name} is not reachable from EEM_Top -> dead entry`);
  info.push(`menu: ${menuClasses.length} classes, ${leafEntries.length} actions`);

  // 1b. every id has a case; the converse (2)
  const act = stripComments(src.sqf['fn_dockAct.sqf'] || '');
  if (!act) problems.push('fn_dockAct.sqf is missing');
  const cases = topLevelCases(act);
  if (act && cases.size === 0) problems.push('fn_dockAct.sqf has no  switch (_id) do { case ... }  this check can read');
  for (const [id, where] of used) {
    if (!cases.has(id)) problems.push(`${where.join(', ')} call dockAct with '${id}' but fn_dockAct.sqf has no case for it -> the click is logged "unknown id" and does nothing`);
  }
  // ids called from SQF: ['id'] call EEM_fnc_dockAct / ["id", x] call ...
  const allSqf = Object.entries(src.sqf).map(([, v]) => stripComments(v)).join('\n');
  const fromSqf = new Set([...allSqf.matchAll(/\[\s*["'](\w+)["'](?:\s*,[^\]]*)?\]\s*call\s+EEM_fnc_dockAct/g)].map((x) => x[1]));
  // prompt answers: the 4th argument of dockPrompt
  const prompts = new Set([...allSqf.matchAll(/call\s+EEM_fnc_dockPrompt/g)].length ? [...allSqf.matchAll(/,\s*"(\w+)"\s*\]\s*call\s+EEM_fnc_dockPrompt/g)].map((x) => x[1]) : []);
  for (const p of prompts) if (!cases.has(p)) problems.push(`a prompt answers with '${p}' but fn_dockAct.sqf has no case for it -> the typed text is thrown away`);
  const cmdSrc = stripComments(src.sqf['fn_dockCmd.sqf'] || '');
  for (const id of cases) {
    if (used.has(id) || fromSqf.has(id) || prompts.has(id)) continue;
    problems.push(`fn_dockAct.sqf handles '${id}' but no control, menu entry, command or prompt reaches it -> dead handler (remove it or wire it)`);
  }
  // Command-line words reach dockAct through fn_dockCmd's own `["id"] call` lines, which fromSqf
  // already counts. cmdSrc is a leftover from before that.
  void cmdSrc;
  info.push(`actions: ${used.size} ids on controls/menu, ${cases.size} cases, ${prompts.size} prompt answers`);

  // 4. idc the SQF addresses exist
  const dockSqf = Object.entries(src.sqf).filter(([f]) => /^fn_(dock|menu|main)\w*\.sqf$/.test(f)).map(([, v]) => v).join('\n');
  const dockClean = stripComments(dockSqf);
  for (const d of dockClean.matchAll(/\[\s*(\d{6})\s*\]\s*call\s+EEM_fnc_dock(?:Ctrl|Sel)/g)) {
    if (!idcs.has(Number(d[1]))) problems.push(`SQF addresses idc ${d[1]} which config.cpp does NOT define -> that control stays null and is silently skipped`);
  }
  for (const d of dockClean.matchAll(/displayCtrl\s+(\d{5,6})/g)) {
    if (!idcs.has(Number(d[1]))) problems.push(`SQF references displayCtrl ${d[1]} which config.cpp does NOT define`);
  }
  for (const d of dockClean.matchAll(/\[\s*(\d{6})\s*,\s*_rows\s*\]\s*call\s+EEM_fnc_dockLists/g)) {
    if (!idcs.has(Number(d[1]))) problems.push(`dockLists targets idc ${d[1]} which config.cpp does NOT define`);
  }
  for (const d of dockClean.matchAll(/\[\s*313870\s*\+\s*_i\s*\]|\[\s*313865\s*\+\s*_i\s*\]/g)) void d;
  for (let i = 0; i < 5; i++) {
    if (!idcs.has(313870 + i)) problems.push(`page group ${313870 + i} is missing (dockTab shows it)`);
    if (!idcs.has(313865 + i)) problems.push(`tab button ${313865 + i} is missing (dockTab highlights it)`);
  }

  // 5. functions declared and present
  const declared = new Set();
  for (const d of cfg.matchAll(/class\s+(\w+)\s*\{\s*(?:preInit\s*=\s*1;\s*|preStart\s*=\s*1;\s*)?\}\s*;/g)) declared.add(d[1]);
  const external = new Set(['openApp', 'localServer', 'resync']);
  // Sync-side hooks the dock calls when they exist; until then each call must sit behind isNil.
  const hooks = new Set(['missionShare', 'missionKeep', 'missionSave', 'worldFollow', 'worldDetach']);
  // The guard stays required once the sync side declares the hook too: a build without that file
  // (or a renamed function) must still not break the dock.
  for (const h of hooks) {
    for (const [f, body] of Object.entries(src.sqf)) {
      if (!/^fn_(dock|menu|main)/.test(f)) continue;
      const b = stripComments(body);
      if (new RegExp('EEM_fnc_' + h + '\\b').test(b) && !new RegExp('isNil\\s+"EEM_fnc_' + h + '"').test(b)) problems.push(`${f} calls the sync hook EEM_fnc_${h} without an isNil guard -> script error while the hook does not exist`);
    }
  }
  // ["EEM_fnc_x", args, whatKey] call EEM_fnc_dockHook: fn_dockHook checks that EEM_fnc_x exists
  // before calling it, so a hook another part of EEM has not written yet is not an error.
  const viaHook = dockClean.replace(/\["EEM_fnc_\w+",[^\n]*?\] call EEM_fnc_dockHook/g, (m) => m.replace(/"EEM_fnc_\w+"/, '""'));
  for (const d of new Set([...viaHook.matchAll(/EEM_fnc_(\w+)/g)].map((x) => x[1]))) {
    if (hooks.has(d) && !declared.has(d)) continue;
    if (!declared.has(d)) problems.push(`SQF calls EEM_fnc_${d} which is not declared in CfgFunctions`);
    else if (!src.files.includes(`fn_${d}.sqf`) && !external.has(d)) problems.push(`EEM_fnc_${d} is declared but addon/functions/fn_${d}.sqf does not exist`);
  }
  for (const e of external) if (!declared.has(e)) problems.push(`EEM_fnc_${e} must be declared in CfgFunctions (the dock and the menu call it)`);
  for (const e of ['openApp', 'localServer']) if (!new RegExp('isNil\\s+"EEM_fnc_' + e + '"').test(act)) problems.push(`fn_dockAct.sqf must tolerate a missing EEM_fnc_${e} (isNil check)`);
  for (const f of src.files) {
    if (!/^fn_dock/.test(f)) continue;
    const n = f.replace(/^fn_|\.sqf$/g, '');
    if (!declared.has(n)) problems.push(`${f} exists but is not declared in CfgFunctions -> it never compiles`);
  }

  // 6. the dock is a controls group of display 313 and shields the mouse
  const dock = classes.find((c) => c.name === 'EEM_Dock');
  if (!dock || dock.base !== 'ctrlControlsGroupNoScrollbars') problems.push('EEM_Dock must be a ctrlControlsGroupNoScrollbars (a group of Eden display 313, not a modal display)');
  const bg = classes.find((c) => c.name === 'EEM_Bg');
  if (!bg || bg.base !== 'ctrlStaticBackground') problems.push('the dock has no ctrlStaticBackground behind its controls -> clicks between buttons fall through to Eden');
  else {
    // The background covers the group as generated, and fn_dockLayout stretches it with the group
    // (anchor "s" 0 0 in fn_dockGeom): a dock taller than its background lets clicks through.
    const dh = dock ? /\bh\s*=\s*"([0-9.]+) \*/.exec(dock.direct) : null;
    const bh = /\bh\s*=\s*"([0-9.]+) \*/.exec(bg.direct);
    const dw = dock ? /\bw\s*=\s*"([0-9.]+) \*/.exec(dock.direct) : null;
    const bw = /\bw\s*=\s*"([0-9.]+) \*/.exec(bg.direct);
    if (!dw || !bw || dw[1] !== bw[1] || !dh || !bh || dh[1] !== bh[1]) problems.push('the dock background does not cover the whole group (as wide and as tall as EEM_Dock)');
    if (!/\[313851, "w", 0, 0\]/.test(src.sqf['fn_dockGeom.sqf'] || '')) problems.push('fn_dockGeom.sqf does not widen the dock background with the panel width (hx [313851, "w", 0, 0]) -> clicks fall through beside it');
    if (!/\[313851, 313850, "s", 0, 0\]/.test(src.sqf['fn_dockGeom.sqf'] || '')) problems.push('fn_dockGeom.sqf does not stretch the dock background (anchor [313851, 313850, "s", 0, 0]) -> clicks fall through below it');
  }
  // Every idc of the run-time layout tables exists (a stale table hides or moves nothing).
  const geo = stripComments(src.sqf['fn_dockGeom.sqf'] || '');
  if (!geo) problems.push('fn_dockGeom.sqf is missing (generated by tools/gen_dock.cjs)');
  for (const d of new Set([...geo.matchAll(/\b(31[34]\d{3})\b/g)].map((x) => Number(x[1])))) {
    if (!idcs.has(d)) problems.push(`fn_dockGeom.sqf names idc ${d}, which config.cpp does not define -> run it again: node tools/gen_dock.cjs`);
  }
  if (!/class\s+display3DEN\s*\{\s*class\s+Controls\s*\{/.test(ui)) problems.push('the dock is not declared in display3DEN >> Controls');
  for (const c of classes) {
    if (!c.base.startsWith('ctrl')) continue;
    if (!/^(ctrlStatic|ctrlStaticBackground|ctrlStaticTitle|ctrlButton|ctrlButtonToolbar|ctrlCheckbox|ctrlEdit|ctrlListbox|ctrlControlsGroup|ctrlControlsGroupNoScrollbars|ctrlMenu|ctrlMenuStrip)$/.test(c.base)) problems.push(`${c.name} derives from ${c.base}, which is not one of the Eden classes this UI declares`);
  }

  // 7. no web panel left, prompt dialog complete, presence setting wired
  if (/\btype\s*=\s*106\s*;/.test(cfg)) problems.push('a CT_WEBBROWSER (type 106) is still in config.cpp -> the HTML panel path must be gone');
  if (/allowedHTMLLoadURIs/.test(cfg)) problems.push('allowedHTMLLoadURIs is still in config.cpp');
  if (/class\s+RscDisplayEEM\s*\{/.test(cfg)) problems.push('the old RscDisplayEEM web window is still in config.cpp');
  for (const n of [313942, 313943, 313944, 313945, 313946]) if (!idcs.has(n)) problems.push(`the prompt dialog lacks idc ${n}`);
  if (!/class\s+RscDisplayEEMInput\s*\{[\s\S]*?onLoad\s*=\s*"[^"]*EEM_fnc_dockPromptLoad/.test(ui)) problems.push('RscDisplayEEMInput must call EEM_fnc_dockPromptLoad from onLoad');
  if (!/class\s+RscDisplayEEMAbout\s*\{[\s\S]*?onLoad\s*=\s*"[^"]*EEM_fnc_dockAboutLoad/.test(ui)) problems.push('RscDisplayEEMAbout must call EEM_fnc_dockAboutLoad from onLoad');
  const pb = stripComments(src.sqf['fn_presenceBuild.sqf'] || '');
  if (!/EEM_presenceActiveOnly/.test(pb)) problems.push('fn_presenceBuild.sqf does not read EEM_presenceActiveOnly -> the presence setting does nothing');
  const prefs = stripComments(src.sqf['fn_actPrefsSet.sqf'] || '');
  if (!/profileNamespace setVariable \["EEM_presenceActiveOnly"/.test(prefs)) problems.push('fn_actPrefsSet.sqf does not persist EEM_presenceActiveOnly in profileNamespace');
  if (!/EEM_fnc_dockInit/.test(stripComments(src.init))) problems.push('init3DEN.sqf never calls EEM_fnc_dockInit -> the dock is never placed');
  if (!/EEM_fnc_dockTap/.test(stripComments(src.sqf['fn_panelTap.sqf'] || ''))) problems.push('fn_panelTap.sqf does not forward frames to EEM_fnc_dockTap -> the merge verdict and the sessions list never arrive');
  for (const e of cfg.matchAll(/".*\\".*/g)) problems.push('config.cpp line has a \\" escape (breaks addon load): ' + e[0].trim().slice(0, 80));

  // 8. Problem report: the entry points open one view (dock page 7), the adapter fn_report reaches the extension, the crash offer
  const rbtn = classes.find((c) => c.name === 'EEM_SetReport');
  if (!rbtn || !/EEM_fnc_dockAct/.test(rbtn.direct) || !/'reportView'/.test(rbtn.direct)) problems.push("the Help button EEM_SetReport is missing or does not call ['reportView'] -> no way to reach the problem report from the dock");
  for (const m of ['EEM_MReport']) if (!menuByName.has(m)) problems.push(`the EEM menu has no ${m} entry (Report a problem)`);
  for (const id of ['reportView', 'reportCreate', 'reportOpt', 'reportOptFlip', 'reportOpenFolder', 'reportCopyPath', 'reportCrashGo']) if (!cases.has(id)) problems.push(`fn_dockAct.sqf has no case '${id}' (Report a problem)`);
  const rp = stripComments((src.sqf['fn_reportProblem.sqf'] || '') + (src.sqf['fn_report.sqf'] || ''));
  for (const c of ['report.bundle', 'report.status', 'report.open']) {
    if (!rp.includes('"' + c + '"')) problems.push(`fn_reportProblem.sqf never calls the extension command ${c} -> the report is not built, polled or shown`);
    if (!src.ext.includes('fn == "' + c + '"')) problems.push(`the extension has no ${c} command but fn_reportProblem.sqf uses it`);
  }
  const rco = stripComments(src.sqf['fn_reportCrashOffer.sqf'] || '');
  if (!rco.includes('"crash.pending"') || !/"reportCrashGo"\s*\]\s*call\s+EEM_fnc_dockPrompt/.test(rco)) problems.push('fn_reportCrashOffer.sqf must read crash.pending and prompt with the answer id reportCrashGo');
  if (!src.ext.includes('fn == "crash.pending"') || !src.ext.includes('fn == "crash.ack"')) problems.push('the extension lacks crash.pending / crash.ack (crash marker)');
  if (!/EEM_fnc_reportCrashOffer/.test(stripComments(src.sqf['fn_dockInit.sqf'] || ''))) problems.push('fn_dockInit.sqf never calls EEM_fnc_reportCrashOffer -> the crash offer is never made');

  // 9. main-menu screen
  if (!/class\s+RscDisplayEEMMain\s*\{[\s\S]*?onLoad\s*=\s*"[^"]*EEM_fnc_mainScreenLoad/.test(ui)) problems.push('RscDisplayEEMMain must exist and call EEM_fnc_mainScreenLoad from onLoad');
  if (!/class\s+RscDisplayEEMMain\s*\{[\s\S]*?onUnload\s*=\s*"[^"]*EEM_fnc_mainStop/.test(ui)) problems.push('RscDisplayEEMMain must call EEM_fnc_mainStop from onUnload -> the listen socket stays open');
  if (!/(?:createDialog|createDisplay)\s+"RscDisplayEEMMain"/.test(stripComments(src.sqf['fn_mainOpen.sqf'] || ''))) problems.push('fn_mainOpen.sqf does not create RscDisplayEEMMain -> the main-menu button opens nothing');
  for (const n of [313990, 313991, 313992, 314005]) if (!idcs.has(n)) problems.push(`the main-menu screen lacks idc ${n}`);
  // The in-game screen must stay reachable from the main menu, with or without the EEM app.
  if (!/ButtonClick", \{\s*\[\]\s*call\s+EEM_fnc_mainOpen\s*;\s*\}/.test(stripComments(src.sqf['fn_mainButton.sqf'] || ''))) problems.push('fn_mainButton.sqf has no main-menu button whose click calls EEM_fnc_mainOpen -> the in-game EEM screen is unreachable without the app');

  info.push(`ui: ${withIdc.length} controls, ${buttons.length} buttons, ${declared.size} functions declared`);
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
  const clone = () => ({ cfg: base.cfg, sqf: Object.assign({}, base.sqf), files: base.files.slice(), init: base.init, ext: base.ext });
  const cases = [
    ['a list handler in another form', (s) => { s.cfg = s.cfg.replace(`onLBSelChanged = "['unsyncedSel'] call EEM_fnc_dockAct;";`, `onLBSelChanged = "[] spawn EEM_fnc_unsyncedFocus;";`); }, /EEM_UnLb onLBSelChanged is not/],
    ['a checkbox with no handler', (s) => { s.cfg = s.cfg.replace(/(class EEM_AdChk0 : ctrlCheckbox \{[\s\S]*?)onCheckedChanged = [^\n]*\n/, '$1'); }, /EEM_AdChk0.*dead box/],
    ['a button with no action', (s) => { s.cfg = s.cfg.replace(/(class EEM_QRedo : ctrlButton \{[\s\S]*?)action = [^\n]*\n/, '$1'); }, /EEM_QRedo.*no action/],
    ['a button whose id has no case', (s) => { s.sqf['fn_dockAct.sqf'] = s.sqf['fn_dockAct.sqf'].replace('case "redo":', 'case "redoo":'); }, /'redo' but fn_dockAct.sqf has no case/],
    // The real 0.7 bug: two cases pasted inside confirmYes's inner switch, unreachable by their buttons.
    ['a case nested in another case\'s switch', (s) => { s.sqf['fn_dockAct.sqf'] = s.sqf['fn_dockAct.sqf'].replace(/\n        case "redo": \{[\s\S]*?\n        \};/, '').replace('case "restoreShrinkGo": { ["restoreShrinkGo", _k] call EEM_fnc_dockAct; };', 'case "restoreShrinkGo": { ["restoreShrinkGo", _k] call EEM_fnc_dockAct; };\n                case "redo": { [] call EEM_fnc_menuRedo; };'); }, /'redo' but fn_dockAct.sqf has no case/],
    ['a dead case', (s) => { s.sqf['fn_dockAct.sqf'] = s.sqf['fn_dockAct.sqf'].replace('case "hide":', 'case "neverClicked": { true; };\n        case "hide":'); }, /'neverClicked'.*dead handler/],
    ['a menu entry with no action', (s) => { s.cfg = s.cfg.replace(/(class EEM_MUndo \{[\s\S]*?)action = [^\n]*\n/, '$1'); }, /EEM_MUndo.*does nothing/],
    ['a menu that lists a missing class', (s) => { s.cfg = s.cfg.replace('"EEM_MLeave"', '"EEM_MLeaveX"'); }, /EEM_MLeaveX.*no such class/],
    ['an idc defined twice', (s) => { s.cfg = s.cfg.replace('idc = 313862;', 'idc = 313863;'); }, /defined twice/],
    ['SQF addressing a missing idc', (s) => { s.sqf['fn_dockRefresh.sqf'] = s.sqf['fn_dockRefresh.sqf'].replace('[313855] call EEM_fnc_dockCtrl', '[319999] call EEM_fnc_dockCtrl'); }, /idc 319999/],
    ['an undeclared function', (s) => { s.cfg = s.cfg.replace('class dockLayout {};', ''); }, /EEM_fnc_dockLayout which is not declared/],
    ['a declared function without a file', (s) => { s.cfg = s.cfg.replace('class dockGoto {};', 'class dockGoto {};\n            class dockGhost {};'); s.sqf['fn_dockAct.sqf'] += '\n[] call EEM_fnc_dockGhost;'; }, /dockGhost.*does not exist/],
    ['a dock that is not a controls group', (s) => { s.cfg = s.cfg.replace('class EEM_Dock : ctrlControlsGroupNoScrollbars', 'class EEM_Dock : ctrlStatic'); }, /EEM_Dock must be a ctrlControlsGroupNoScrollbars/],
    ['no click shield', (s) => { s.cfg = s.cfg.replace('class EEM_Bg : ctrlStaticBackground', 'class EEM_Bg : ctrlStatic'); }, /no ctrlStaticBackground/],
    ['a background that does not stretch with the dock', (s) => { s.sqf['fn_dockGeom.sqf'] = s.sqf['fn_dockGeom.sqf'].replace('[313851, 313850, "s", 0, 0]', '[313851, 313850, "b", 0, 0]'); }, /does not stretch the dock background/],
    ['a layout table naming a missing idc', (s) => { s.sqf['fn_dockGeom.sqf'] = s.sqf['fn_dockGeom.sqf'].replace('_r = [314028,', '_r = [314999, 314028,'); }, /names idc 314999/],
    ['the web panel coming back', (s) => { s.cfg = s.cfg.replace('class EEM_Bg : ctrlStaticBackground {', 'class EEM_Bg : ctrlStaticBackground {\n type = 106;'); }, /type 106/],
    ['a prompt whose answer has no case', (s) => { s.sqf['fn_dockAct.sqf'] = s.sqf['fn_dockAct.sqf'].replace('case "setNameGo":', 'case "setNameGone":'); }, /'setNameGo'/],
    ['a presence setting that does nothing', (s) => { s.sqf['fn_presenceBuild.sqf'] = s.sqf['fn_presenceBuild.sqf'].replace(/EEM_presenceActiveOnly/g, 'EEM_other'); }, /does nothing/],
    ['a dockInit that nobody calls', (s) => { s.init = s.init.replace('EEM_fnc_dockInit', 'EEM_fnc_nothing'); }, /never calls EEM_fnc_dockInit/],
    ['a problem report entry with no case', (s) => { s.sqf['fn_dockAct.sqf'] = s.sqf['fn_dockAct.sqf'].replace('case "reportView":', 'case "reportViewX":'); }, /'reportView' but fn_dockAct.sqf has no case/],
    ['a report that is never polled', (s) => { s.sqf['fn_reportProblem.sqf'] = s.sqf['fn_reportProblem.sqf'].replace('"report.status"', '"report.stat"'); }, /never calls the extension command report.status/],
    ['an extension without report.bundle', (s) => { s.ext = s.ext.replace('fn == "report.bundle"', 'fn == "report.bundel"'); }, /extension has no report.bundle/],
    ['a crash offer nobody makes', (s) => { s.sqf['fn_dockInit.sqf'] = s.sqf['fn_dockInit.sqf'].replace('EEM_fnc_reportCrashOffer', 'EEM_fnc_nothing'); }, /never calls EEM_fnc_reportCrashOffer/],
    ['a main-menu screen with no onLoad', (s) => { s.cfg = s.cfg.replace(/EEM_fnc_mainScreenLoad/g, 'EEM_fnc_nothing'); }, /RscDisplayEEMMain must exist/],
    ['a main-menu screen that leaves the socket open', (s) => { s.cfg = s.cfg.replace(/onUnload = "\[\] call EEM_fnc_mainStop;"/, 'onUnload = "";'); }, /onUnload/],
    ['a main-menu button that opens nothing', (s) => { s.sqf['fn_mainOpen.sqf'] = s.sqf['fn_mainOpen.sqf'].replaceAll('"RscDisplayEEMMain"', '"RscDisplayEEMMainX"'); }, /does not create RscDisplayEEMMain/],
    ['a main menu with no way to the in-game screen', (s) => { s.sqf['fn_mainButton.sqf'] = s.sqf['fn_mainButton.sqf'].replaceAll('{ [] call EEM_fnc_mainOpen; }', '{ [] call EEM_fnc_openApp; }'); }, /in-game EEM screen is unreachable/],
    ['a sync hook called without isNil', (s) => { s.sqf['fn_dockMissionSave.sqf'] = s.sqf['fn_dockMissionSave.sqf'].replace('if (!isNil "EEM_fnc_missionSave") exitWith', 'if (true) exitWith'); }, /EEM_fnc_missionSave without an isNil guard/],
    ['a "/*" inside a line comment hiding the other files', (s) => { s.sqf['fn_aaa.sqf'] = '// see addons/*/addon.json'; s.sqf['fn_zzz.sqf'] = '// x.*/a.* values'; s.sqf['fn_dockAct.sqf'] = s.sqf['fn_dockAct.sqf'].replace('case "setNameGo":', 'case "setNameGone":'); }, /a prompt answers with 'setNameGo'/],
    ['a missing openApp isNil guard', (s) => { s.sqf['fn_dockAct.sqf'] = s.sqf['fn_dockAct.sqf'].replaceAll('isNil "EEM_fnc_openApp"', 'false'); }, /tolerate a missing EEM_fnc_openApp/]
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
