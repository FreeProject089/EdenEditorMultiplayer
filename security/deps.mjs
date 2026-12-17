#!/usr/bin/env node
// EEM dependency policy (AGENTS.md rule 3), as a report the security gate reads.
//
// What ships is Rust, and rule 3 is the only dependency audit it needs: there is no registry crate to scan
// if none is allowed in. This file checks, from the manifests and lock files in the repository:
//
//   server-rs   standard library only: no [dependencies] entry of any kind, and Cargo.lock lists the
//               package itself and nothing else (a crate pulled in sideways shows up there)
//   eem-common  the same (the app links it, so it must stay as clean as the server)
//   app-native  the crates compiled into EEM.exe are exactly APP_ALLOWED (+ eem-common by path), and that
//               list is the one AGENTS.md rule 3 prints. Adding a crate means changing both, on purpose.
//               Test-only crates (dev-dependencies, never in a player's download) are pinned to APP_DEV.
//
// Every breach is a CRITICAL finding and the gate blocks on it unconditionally (security/gate.mjs).
//   node security/deps.mjs [--out security/reports/deps-policy.json]   exit 1 on a breach
// Zero dependencies, like the gate.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The crates AGENTS.md rule 3 allows in the native app. Keep in step with that rule; the check compares them. */
export const APP_ALLOWED = ['eframe', 'miniz_oxide', 'windows-sys'];
/** Test-only crates of app-native (snapshot tests). Not shipped; pinned so an addition is a visible change here. */
export const APP_DEV = ['egui_kittest', 'image'];
/** In-repository crates: path dependencies, part of this repository, not third-party. */
export const LOCAL = ['eem-common'];

const DEP_TABLE = /^(?:target\.[^.]+(?:\.[^.]+)*\.)?(dependencies|dev-dependencies|build-dependencies)$/;

/** Minimal Cargo.toml reader: { name, sections: { 'dependencies'|'dev-dependencies'|'build-dependencies': [{ name, path }] } }. */
export function readManifest(text) {
  const out = { name: '', deps: { dependencies: [], 'dev-dependencies': [], 'build-dependencies': [] } };
  let table = '';
  let inline = null; // [dependencies.foo] style
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\s+#.*$/, '').trim();
    if (!raw || raw.startsWith('#')) continue;
    const h = /^\[([^\[\]]+)\]$/.exec(raw);
    if (h) {
      // target.'cfg(windows)'.dependencies -> target.cfg.dependencies for matching
      const key = h[1].trim().replace(/'[^']*'|"[^"]*"/g, 'cfg');
      inline = null;
      const sub = /^(?:target\.[^.]+\.)?(dependencies|dev-dependencies|build-dependencies)\.([A-Za-z0-9_-]+)$/.exec(key);
      if (sub) { table = ''; inline = { kind: sub[1], dep: { name: sub[2], path: '' } }; out.deps[sub[1]].push(inline.dep); continue; }
      const m = DEP_TABLE.exec(key);
      table = m ? m[1] : key;
      continue;
    }
    if (/^\[\[/.test(raw)) { table = raw; inline = null; continue; }
    const kv = /^([A-Za-z0-9_-]+|"[^"]+")\s*=\s*(.*)$/.exec(raw);
    if (!kv) continue;
    const k = kv[1].replace(/"/g, '');
    if (inline) { if (k === 'path') inline.dep.path = kv[2].replace(/["']/g, ''); continue; }
    if (table === 'package' && k === 'name' && !out.name) out.name = kv[2].replace(/["']/g, '').trim();
    if (out.deps[table]) {
      const p = /path\s*=\s*"([^"]+)"/.exec(kv[2]);
      out.deps[table].push({ name: k, path: p ? p[1] : '' });
      // a multi-line inline table or array: skip to its end
      let depth = (kv[2].match(/[\[{]/g) || []).length - (kv[2].match(/[\]}]/g) || []).length;
      while (depth > 0 && i + 1 < lines.length) { i++; depth += (lines[i].match(/[\[{]/g) || []).length - (lines[i].match(/[\]}]/g) || []).length; }
    }
  }
  return out;
}

/** Package names in a Cargo.lock. */
export function lockPackages(text) {
  const names = [];
  const re = /^\[\[package\]\]\s*\r?\nname\s*=\s*"([^"]+)"/gm;
  let m;
  while ((m = re.exec(String(text)))) names.push(m[1]);
  return names;
}

/** The crates AGENTS.md rule 3 names: the backticked list in its "native app is the one exception" sentence. */
export function agentsAllowList(agentsText) {
  const rule = /\n3\. \*\*No runtime dependency\.\*\*([\s\S]*?)\n\d\. \*\*/.exec(String(agentsText));
  if (!rule) return null;
  const list = /\(([^()]*?);\s*see/.exec(rule[1].replace(/\s+/g, ' '));
  if (!list) return null;
  return (list[1].match(/`([^`]+)`/g) || []).map((s) => s.slice(1, -1)).sort();
}

const sameSet = (a, b) => a.length === b.length && a.slice().sort().every((x, i) => x === b.slice().sort()[i]);

/**
 * Check the repository at `root`. Returns { checked: [...], findings: [{ severity, title, detail }] }.
 * `read(rel)` can be replaced by the self-test to feed manifests without touching the disk.
 */
export function checkDeps(root, read) {
  const rd = read || ((rel) => { try { return fs.readFileSync(path.join(root, rel), 'utf8'); } catch (_) { return null; } });
  const findings = [];
  const checked = [];
  const bad = (title, detail) => findings.push({ severity: 'CRITICAL', title, detail });

  for (const crate of ['server-rs', 'eem-common']) {
    const toml = rd(crate + '/Cargo.toml');
    if (toml === null) { bad(crate + ': Cargo.toml missing', 'the dependency policy cannot be checked'); continue; }
    const man = readManifest(toml);
    const all = [].concat(man.deps.dependencies, man.deps['build-dependencies'], man.deps['dev-dependencies']);
    for (const d of all) bad(crate + ': dependency ' + d.name, crate + ' is standard library only (AGENTS.md rule 3): remove ' + d.name + ' from Cargo.toml');
    const lock = rd(crate + '/Cargo.lock');
    if (lock === null) {
      if (crate === 'server-rs') bad('server-rs: Cargo.lock missing', 'the shipped server is built --locked; its lock file must be in the repository');
    } else {
      const extra = lockPackages(lock).filter((n) => n !== man.name);
      for (const n of extra) bad(crate + ': Cargo.lock lists ' + n, crate + ' must lock only itself (' + man.name + '); a crate came in through the lock file');
    }
    checked.push(crate + ' (' + (man.name || '?') + '): ' + all.length + ' dependencies');
  }

  const appToml = rd('app-native/Cargo.toml');
  if (appToml === null) bad('app-native: Cargo.toml missing', 'the dependency policy cannot be checked');
  else {
    const man = readManifest(appToml);
    const shipped = [].concat(man.deps.dependencies, man.deps['build-dependencies']);
    for (const d of shipped) {
      if (LOCAL.includes(d.name)) {
        if (!d.path) bad('app-native: ' + d.name + ' from a registry', d.name + ' is this repository\'s crate: it must come by path, not from crates.io');
      } else if (!APP_ALLOWED.includes(d.name)) {
        bad('app-native: crate ' + d.name + ' is not allowed', 'AGENTS.md rule 3 allows ' + APP_ALLOWED.join(', ') + ' in the app; ' + d.name + ' would ship in every player\'s download. Justify it, then add it to rule 3 and to APP_ALLOWED in security/deps.mjs');
      }
    }
    for (const n of APP_ALLOWED) if (!shipped.some((d) => d.name === n)) bad('app-native: ' + n + ' allowed but not used', 'drop it from AGENTS.md rule 3 and APP_ALLOWED, so the list stays the real one');
    for (const d of man.deps['dev-dependencies']) {
      if (!APP_DEV.includes(d.name) && !LOCAL.includes(d.name)) bad('app-native: test crate ' + d.name + ' is not pinned', 'test-only crates are listed in APP_DEV in security/deps.mjs; add it there on purpose');
    }
    checked.push('app-native (' + (man.name || '?') + '): ' + shipped.map((d) => d.name).sort().join(', ') + '; tests: ' + man.deps['dev-dependencies'].map((d) => d.name).sort().join(', '));
  }

  const agents = rd('AGENTS.md');
  const rule3 = agents === null ? null : agentsAllowList(agents);
  if (!rule3) bad('AGENTS.md rule 3: crate list not found', 'the list of app crates in rule 3 could not be read; the policy and the rule must name the same crates');
  else if (!sameSet(rule3, APP_ALLOWED)) bad('AGENTS.md rule 3 and security/deps.mjs disagree', 'rule 3 names ' + rule3.join(', ') + '; APP_ALLOWED is ' + APP_ALLOWED.join(', '));
  else checked.push('AGENTS.md rule 3 names ' + rule3.join(', '));

  return { checked, findings };
}

function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const outIdx = argv.indexOf('--out');
  const out = outIdx >= 0 ? argv[outIdx + 1] : path.join(process.env.REPORTS_DIR || path.join(root, 'security', 'reports'), 'deps-policy.json');
  const r = checkDeps(root);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ tool: 'deps-policy', rule: 'AGENTS.md rule 3', ...r }, null, 2) + '\n');
  for (const c of r.checked) console.log('ok    ' + c);
  for (const f of r.findings) console.error('FAIL  ' + f.title + ': ' + f.detail);
  console.log('deps-policy: ' + (r.findings.length ? r.findings.length + ' breach(es)' : 'clean') + ' -> ' + out);
  process.exit(r.findings.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main(process.argv.slice(2));
