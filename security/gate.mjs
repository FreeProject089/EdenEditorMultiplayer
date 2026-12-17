#!/usr/bin/env node
// EEM security gate — the single place that decides whether a run may proceed.
//
// Zero dependencies on purpose: it runs in CI before anything is installed, and
// it must be runnable on a bare `node security/gate.mjs` so an auditor can
// reproduce a verdict by hand.
//
// Rules (docs/dev/security.md, "The gate"):
//   LOW / INFO          never block
//   MEDIUM              block only if the effective threshold is 'medium'
//   HIGH / CRITICAL     block by default (threshold 'high')
//   secret found        blocks, unless SECURITY_BLOCK_SECRETS=false
//   dependency policy   a breach of AGENTS.md rule 3 (security/deps.mjs) always blocks: no switch turns it off
//   no published fix    reported; blocks only if SECURITY_BLOCK_UNFIXED=true
//   MISSING REPORT      FAILS. A scanner that did not run has not "found nothing".
//
// Effective threshold per tool: SECURITY_BLOCK_LEVEL_<TOOL> overrides
// SECURITY_BLOCK_LEVEL, which defaults to 'high'.
//
// Usage:  node security/gate.mjs [--out summary.md]
// Inputs: $REPORTS_DIR (default security/reports), see the parsers below.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SEV_RANK = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
const THRESHOLD_RANK = { none: -1, info: 0, low: 1, medium: 2, high: 3, critical: 4 };
// "LOW/INFO ne bloque jamais": whatever the threshold says, the lowest
// blockable severity is MEDIUM. A threshold of 'low' therefore means
// "MEDIUM and above", not "LOW and above".
const MIN_BLOCKABLE_RANK = SEV_RANK.MEDIUM;

/** Files a scanner MUST produce. Absence is a hard failure, on purpose. */
export const REQUIRED_REPORTS = [
  { tool: 'gitleaks', file: 'gitleaks.json', kind: 'secrets' },
  { tool: 'semgrep', file: 'semgrep.json', kind: 'sast' },
  { tool: 'trivy-fs', file: 'trivy-fs.json', kind: 'deps' },
  { tool: 'trivy-image', file: 'trivy-image.json', kind: 'deps' },
  { tool: 'nuclei', file: 'nuclei.json', kind: 'dast' },
  { tool: 'zap', file: 'zap.json', kind: 'dast' },
  // What ships is Rust with no registry crate in the server and an allow-list in the app: the check that it stays
  // that way is security/deps.mjs, and its report is required like any scanner's.
  { tool: 'deps-policy', file: 'deps-policy.json', kind: 'deps' },
];

/** Tools whose findings block whatever the severity threshold says. */
const ALWAYS_BLOCKS = ['deps-policy'];

// trivy-image needs a container image. This project ships no image, so the
// workflow writes a well-formed "scanned 0 images" stub. We still require the
// file to EXIST, so a broken scanner cannot masquerade as a clean result.
export const OPTIONAL_REPORTS = [];

function envFlag(name, dflt) {
  const v = process.env[name];
  if (v === undefined || v === '') return dflt;
  return !/^(false|0|no|off)$/i.test(String(v).trim());
}

function envStr(name, dflt) {
  const v = process.env[name];
  return v === undefined || v === '' ? dflt : String(v).trim();
}

/** Effective blocking threshold for one tool. */
export function thresholdFor(tool) {
  const scoped = envStr(`SECURITY_BLOCK_LEVEL_${tool.toUpperCase().replace(/-/g, '_')}`, '');
  const raw = scoped || envStr('SECURITY_BLOCK_LEVEL', 'high');
  const key = raw.toLowerCase();
  if (!(key in THRESHOLD_RANK)) {
    throw new Error(
      `SECURITY_BLOCK_LEVEL${scoped ? '_' + tool.toUpperCase().replace(/-/g, '_') : ''}="${raw}" is not one of ` +
      Object.keys(THRESHOLD_RANK).join('|')
    );
  }
  return key;
}

const sev = (s) => {
  const k = String(s || 'INFO').toUpperCase();
  return k in SEV_RANK ? k : 'INFO';
};
const rank = (s) => SEV_RANK[sev(s)];

// ---------------------------------------------------------------- parsers
// Each returns an array of findings: { severity, title, detail, fixAvailable }

function parseGitleaks(doc) {
  const out = [];
  for (const leak of asArray(doc)) {
    if (!leak || typeof leak !== 'object') continue;
    out.push({
      severity: 'CRITICAL', // a leaked credential is always actionable-now
      title: `secret: ${leak.RuleID || 'unknown-rule'}`,
      detail: `${leak.File || '?'}:${leak.StartLine || '?'} ${leak.Description || ''}`.trim(),
      fixAvailable: true,
    });
  }
  return out;
}

function parseSemgrep(doc) {
  const out = [];
  for (const r of asArray(doc && doc.results)) {
    if (!r || typeof r !== 'object') continue;
    const extra = r.extra || {};
    out.push({
      severity: extra.impact || extra.severity || 'MEDIUM',
      title: `${r.check_id || 'semgrep'} — ${extra.message || ''}`.trim(),
      detail: `${r.path || '?'}:${r.start && r.start.line ? r.start.line : '?'}`,
      fixAvailable: !!(extra.fix || r.extra && r.extra.fix),
    });
  }
  return out;
}

function parseTrivy(doc) {
  const out = [];
  for (const res of asArray(doc && doc.Results)) {
    if (!res || typeof res !== 'object') continue;
    const target = res.Target || res.Class || res.Type || '?';
    for (const v of asArray(res.Vulnerabilities)) {
      if (!v || typeof v !== 'object') continue;
      out.push({
        severity: v.Severity || 'MEDIUM',
        title: `${v.VulnerabilityID} in ${target}`,
        detail: (v.PkgName || '?') + (v.InstalledVersion ? '@' + v.InstalledVersion : '') +
          (v.FixedVersion ? ' -> ' + v.FixedVersion : ' (no fix)'),
        fixAvailable: !!(v.FixedVersion && String(v.FixedVersion).length > 0),
      });
    }
    for (const m of asArray(res.Misconfigurations)) {
      if (!m || typeof m !== 'object') continue;
      out.push({
        severity: m.Severity || 'MEDIUM',
        title: `misconfig ${m.ID} in ${target}`,
        detail: m.Title || m.Description || '',
        fixAvailable: true,
      });
    }
  }
  return out;
}

function parseNuclei(doc) {
  const out = [];
  for (const f of asArray(doc && doc.findings)) {
    if (!f || typeof f !== 'object') continue;
    out.push({
      severity: f.severity || 'INFO',
      title: `${f['template-id'] || f.templateID || 'template'}`,
      // 'matched-at' needs brackets: f.matched-at reads as f.matched minus an undefined `at` and throws.
      detail: [f['matched-at'], f.matcher_name].filter(Boolean).join(' '),
      fixAvailable: false, // nuclei reports exposure, not a package fix
    });
  }
  return out;
}

function parseZap(doc) {
  const out = [];
  const sites = [].concat(asArray(doc && doc.site));
  for (const s of sites) {
    for (const a of asArray(s && s.alerts)) {
      const risk = String((a && a.riskcode) || '').toUpperCase();
      // ZAP riskcode: 0 informational, 1 low, 2 medium, 3 high, 4 confirmed
      // risk. Map onto our vocabulary; anything unrecognised stays INFO.
      const map = { '0': 'INFO', '1': 'LOW', '2': 'MEDIUM', '3': 'HIGH', '4': 'HIGH' };
      out.push({
        severity: map[risk] || 'INFO',
        title: (a && a.alert) || 'zap alert',
        detail: [a && a.name, a && a.evidence].filter(Boolean).join(' — '),
        fixAvailable: true,
      });
    }
  }
  return out;
}

function parseDepsPolicy(doc) {
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.findings)) throw new Error('deps-policy.json has no findings array');
  return doc.findings.filter((x) => x && typeof x === 'object').map((x) => ({
    severity: 'CRITICAL', // a crate the rule does not allow ships in every download
    title: `dependency policy: ${x.title || 'breach'}`,
    detail: x.detail || '',
    fixAvailable: true,
  }));
}

const PARSERS = {
  'deps-policy': parseDepsPolicy,
  gitleaks: parseGitleaks,
  semgrep: parseSemgrep,
  'trivy-fs': parseTrivy,
  'trivy-image': parseTrivy,
  nuclei: parseNuclei,
  zap: parseZap,
};

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v === null || v === undefined) return [];
  return [v];
}

// ---------------------------------------------------------------- gate

/**
 * Decide on a set of findings.
 * Exported so security/gate.test.mjs can exercise every rule without spawning CI.
 */
export function decide(findingsByTool, opts = {}) {
  const blockSecrets = opts.blockSecrets !== undefined ? opts.blockSecrets : envFlag('SECURITY_BLOCK_SECRETS', true);
  const blockUnfixed = opts.blockUnfixed !== undefined ? opts.blockUnfixed : envFlag('SECURITY_BLOCK_UNFIXED', false);
  const thresholdOf = opts.thresholdFor || thresholdFor;

  const rows = [];
  const blockers = [];
  const advisories = [];
  const unfixed = [];

  for (const [tool, findings] of Object.entries(findingsByTool)) {
    const thrName = thresholdOf(tool);
    const thr = THRESHOLD_RANK[thrName];
    // LOW/INFO never block, whatever the threshold says: a threshold of 'low'
    // means "MEDIUM and above", not "LOW and above".
    const floor = Math.max(MIN_BLOCKABLE_RANK, thr);
    const isSecretTool = tool === 'gitleaks';
    for (const f of findings) {
      const r = rank(f.severity);
      // A secret blocks independently of the severity mapping and of the
      // threshold, unless explicitly disabled: a live credential is not a
      // severity debate.
      const blocks = ALWAYS_BLOCKS.includes(tool) ? true : isSecretTool ? blockSecrets : (thr >= 0 && r >= floor);
      // "no published fix" is advisory by default.
      if (!f.fixAvailable) unfixed.push({ tool, ...f });
      const row = { tool, severity: sev(f.severity), title: f.title, detail: f.detail, blocks };
      rows.push(row);
      if (blocks) blockers.push(row);
      else if (r >= 2) advisories.push(row); // MEDIUM+ non-blocking is worth showing
    }
  }
  return { rows, blockers, advisories, unfixed, pass: blockers.length === 0 };
}

function loadReports(dir) {
  const findingsByTool = {};
  const missing = [];
  const malformed = [];
  for (const req of REQUIRED_REPORTS.concat(OPTIONAL_REPORTS)) {
    const p = path.join(dir, req.file);
    if (!fs.existsSync(p)) {
      if (OPTIONAL_REPORTS.includes(req)) continue;
      missing.push(req.file);
      continue;
    }
    let doc;
    try {
      doc = JSON.parse(fs.readFileSync(p, 'utf8'));
      findingsByTool[req.tool] = (PARSERS[req.tool] || (() => []))(doc);
    } catch (e) {
      malformed.push(`${req.file}: ${e.message}`);
      continue;
    }
  }
  return { findingsByTool, missing, malformed };
}

function mdEscape(s) {
  return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').trim();
}

export function renderMarkdown(state, meta) {
  const L = [];
  L.push('## Security gate');
  L.push('');
  L.push(`**Verdict: ${state.pass ? 'PASS' : 'FAIL'}**`);
  L.push('');
  L.push('| Tool | Severity | Blocking | Finding | Detail |');
  L.push('|---|---|---|---|---|');
  if (state.rows.length === 0) {
    L.push('| _(no findings)_ | — | — | — | — |');
  }
  for (const r of state.rows.sort((a, b) => rank(b.severity) - rank(a.severity))) {
    L.push(`| ${mdEscape(r.tool)} | ${r.severity} | ${r.blocks ? '**yes**' : 'no'} | ${mdEscape(r.title)} | ${mdEscape(r.detail)} |`);
  }
  L.push('');

  L.push('### Thresholds');
  L.push('');
  L.push('| Tool | Blocks at |');
  L.push('|---|---|');
  for (const req of REQUIRED_REPORTS) {
    L.push(`| ${req.tool} | \`${ALWAYS_BLOCKS.includes(req.tool) ? 'always' : thresholdFor(req.tool)}\` |`);
  }
  L.push('');
  L.push(`- secrets block: \`${envFlag('SECURITY_BLOCK_SECRETS', true)}\``);
  L.push(`- unfixed advisories block: \`${envFlag('SECURITY_BLOCK_UNFIXED', false)}\``);
  L.push('');

  if (state.unfixed.length) {
    L.push('<details><summary>Findings with no published fix (advisory unless SECURITY_BLOCK_UNFIXED=true)</summary>');
    L.push('');
    for (const u of state.unfixed) L.push(`- **${mdEscape(u.tool)}** ${mdEscape(u.title)} — ${mdEscape(u.detail)}`);
    L.push('');
    L.push('</details>');
    L.push('');
  }

  if (meta && meta.missing && meta.missing.length) {
    L.push('> [!IMPORTANT]');
    L.push('> **Reports missing — treated as a FAILURE.** A scanner that did not run has not "found nothing":');
    for (const m of meta.missing) L.push(`> - \`${m}\``);
    L.push('');
  }
  if (meta && meta.malformed && meta.malformed.length) {
    L.push('> [!CAUTION]');
    L.push('> **Unparseable reports — treated as a FAILURE:**');
    for (const m of meta.malformed) L.push(`> - ${mdEscape(m)}`);
    L.push('');
  }
  if (meta && meta.runUrl) {
    L.push(`[Full run log](${meta.runUrl})`);
    L.push('');
  }
  return L.join('\n');
}

function main(argv) {
  const outIdx = argv.indexOf('--out');
  const outPath = outIdx >= 0 ? argv[outIdx + 1] : '';
  const dir = envStr('REPORTS_DIR', 'security/reports');

  const { findingsByTool, missing, malformed } = loadReports(dir);
  const state = decide(findingsByTool);

  const runUrl = process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : '';

  // Missing/malformed reports are a failure even when no finding was produced.
  const hardFail = missing.length > 0 || malformed.length > 0;
  const finalPass = state.pass && !hardFail;
  const md = renderMarkdown({ ...state, pass: finalPass }, { missing, malformed, runUrl });

  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, md, 'utf8');
  }
  const summaryFile = envStr('GITHUB_STEP_SUMMARY', '');
  if (summaryFile) fs.appendFileSync(summaryFile, md + '\n', 'utf8');

  console.log(md);
  if (!finalPass) {
    if (hardFail) console.error('security-gate: FAIL (missing or unparseable reports)');
    else console.error('security-gate: FAIL (blocking findings)');
    process.exit(1);
  }
  console.log('security-gate: PASS');
}

// Run main() only when executed directly. Comparing import.meta.url to
// process.argv[1] is wrong on Windows: argv[1] is "C:\...\gate.mjs" while
// import.meta.url is "file:///C:/.../gate.mjs". Resolve both to real paths.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
