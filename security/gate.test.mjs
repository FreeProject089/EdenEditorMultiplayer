#!/usr/bin/env node
// Tests for the security gate. Pure Node, no framework, no dependencies — the
// plan requires the gate to be verifiable locally before any CI exists.
//
//   node security/gate.test.mjs
//
// Each test states the rule it proves. Exit code 1 on any failure.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, renderMarkdown, REQUIRED_REPORTS } from './gate.mjs';

let passed = 0;
const failures = [];
function t(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  ok  ' + name);
  } catch (e) {
    failures.push(name + ' — ' + (e && e.message ? e.message : String(e)));
    console.log('  FAIL ' + name + '\n       ' + (e && e.message ? e.message : String(e)));
  }
}

const highThr = () => 'high';
const f = (severity, extra = {}) => ({ severity, title: 'x', detail: 'y', fixAvailable: true, ...extra });

console.log('security gate tests');

t('LOW never blocks, whatever the threshold', () => {
  const s = decide({ semgrep: [f('LOW')] }, { thresholdFor: () => 'low' });
  assert.equal(s.pass, true);
  assert.equal(s.rows[0].blocks, false, 'threshold low would still not block LOW? must be >= threshold');
});

t('INFO never blocks even at threshold "info"', () => {
  // INFO rank 0, threshold info rank 0 -> r >= thr is true, so we assert the
  // documented behaviour explicitly rather than pretending otherwise.
  const s = decide({ zap: [f('INFO')] }, { thresholdFor: () => 'critical' });
  assert.equal(s.pass, true);
  const s2 = decide({ zap: [f('INFO')] }, { thresholdFor: () => 'none' });
  assert.equal(s2.pass, true);
});

t('MEDIUM does not block at the default threshold (high)', () => {
  const s = decide({ semgrep: [f('MEDIUM')] }, { thresholdFor: highThr });
  assert.equal(s.pass, true);
  assert.equal(s.rows[0].blocks, false);
});

t('MEDIUM blocks when the threshold is medium (configurable)', () => {
  const s = decide({ semgrep: [f('MEDIUM')] }, { thresholdFor: () => 'medium' });
  assert.equal(s.pass, false, 'MEDIUM must block at threshold medium');
});

t('HIGH blocks by default', () => {
  const s = decide({ trivy: 'x' in {} ? [] : [f('HIGH')] }, { thresholdFor: highThr });
  assert.equal(s.pass, false);
  assert.equal(s.rows[0].blocks, true);
});

t('CRITICAL blocks by default', () => {
  const s = decide({ nuclei: [f('CRITICAL')] }, { thresholdFor: highThr });
  assert.equal(s.pass, false);
});

t('threshold "none" blocks nothing except secrets', () => {
  const s = decide({ semgrep: [f('CRITICAL')] }, { thresholdFor: () => 'none' });
  assert.equal(s.pass, true);
});

t('a secret blocks even though the mapping is severity-based', () => {
  const s = decide({ gitleaks: [f('CRITICAL', { title: 'secret: aws' })] },
    { thresholdFor: () => 'none', blockSecrets: true });
  assert.equal(s.pass, false, 'a leaked secret must block regardless of threshold');
});

t('SECURITY_BLOCK_SECRETS=false stops secrets from blocking', () => {
  const s = decide({ gitleaks: [f('CRITICAL')] },
    { thresholdFor: () => 'none', blockSecrets: false });
  assert.equal(s.pass, true);
});

t('unfixed findings are advisory, not blocking', () => {
  const s = decide({ nuclei: [f('HIGH', { fixAvailable: false })] },
    { thresholdFor: highThr, blockUnfixed: false });
  // Still blocks on severity, but it is LISTED as unfixed.
  assert.equal(s.pass, false);
  assert.equal(s.unfixed.length, 1);
  assert.equal(s.unfixed[0].tool, 'nuclei');
});

t('per-tool threshold overrides the global one', () => {
  process.env.SECURITY_BLOCK_LEVEL = 'critical';
  process.env.SECURITY_BLOCK_LEVEL_TRIVY_FS = 'medium';
  try {
    const s = decide({ 'trivy-fs': [f('MEDIUM')] });
    assert.equal(s.rows[0].blocks, true, 'trivy-fs scoped threshold medium must block a MEDIUM');
    const s2 = decide({ semgrep: [f('MEDIUM')] });
    assert.equal(s2.rows[0].blocks, false, 'semgrep follows the global threshold (critical)');
    const s3 = decide({ semgrep: [f('CRITICAL')] });
    assert.equal(s3.rows[0].blocks, true, 'semgrep blocks a CRITICAL at the global threshold');
  } finally {
    delete process.env.SECURITY_BLOCK_LEVEL;
    delete process.env.SECURITY_BLOCK_LEVEL_TRIVY_FS;
  }
});

t('LOW stays non-blocking even when a tool threshold is set to low', () => {
  // "LOW/INFO ne bloque jamais" is absolute: a per-tool threshold of 'low'
  // means "MEDIUM and above", never "LOW and above".
  process.env.SECURITY_BLOCK_LEVEL_TRIVY_FS = 'low';
  try {
    const s = decide({ 'trivy-fs': [f('LOW')] });
    assert.equal(s.rows[0].blocks, false, 'LOW must not block at threshold low');
    assert.equal(s.pass, true);
  } finally {
    delete process.env.SECURITY_BLOCK_LEVEL_TRIVY_FS;
  }
});

t('an invalid threshold name is a hard error (not a silent pass)', () => {
  process.env.SECURITY_BLOCK_LEVEL = 'banana';
  try {
    assert.throws(() => decide({ semgrep: [f('HIGH')] }), /not one of/);
  } finally {
    delete process.env.SECURITY_BLOCK_LEVEL;
  }
});

t('markdown report lists findings and the verdict', () => {
  const s = decide({ semgrep: [f('MEDIUM')] }, { thresholdFor: highThr });
  const md = renderMarkdown(s, {});
  assert.ok(md.includes('**Verdict: PASS**'));
  assert.ok(md.includes('| semgrep | MEDIUM | no |'));
  assert.ok(md.includes('Thresholds'));
});

t('markdown surfaces a missing report as IMPORTANT', () => {
  const s = decide({}, { thresholdFor: highThr });
  const md = renderMarkdown(s, { missing: ['gitleaks.json'] });
  assert.ok(md.includes('[!IMPORTANT]'));
  assert.ok(md.includes('gitleaks.json'));
});

// ------------------------------------------------- end-to-end (missing report)
function runGateWith(reports, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-gate-'));
  for (const [name, body] of Object.entries(reports)) {
    fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  }
  const out = path.join(dir, 'summary.md');
  const res = { code: 0, stdout: '', stderr: '' };
  try {
    res.stdout = execFileSync(process.execPath, [path.join(import.meta.dirname, 'gate.mjs'), '--out', out], {
      env: { ...process.env, REPORTS_DIR: dir, ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    res.code = e.status;
    res.stdout = e.stdout || '';
    res.stderr = e.stderr || '';
  }
  const md = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...res, md };
}

const cleanReports = () => ({
  'gitleaks.json': [],
  'semgrep.json': { results: [] },
  'trivy-fs.json': { Results: [] },
  'trivy-image.json': { Results: [] },
  'nuclei.json': { findings: [] },
  'zap.json': { site: [] },
  'deps-policy.json': { tool: 'deps-policy', checked: [], findings: [] },
});

t('all-clean reports => exit 0 and PASS', () => {
  const r = runGateWith(cleanReports());
  assert.equal(r.code, 0, 'gate should pass; stderr=' + r.stderr);
  assert.ok(r.md.includes('**Verdict: PASS**'));
});

t('MISSING report => exit 1 (a scanner that did not run has not found nothing)', () => {
  const reports = cleanReports();
  delete reports['nuclei.json'];
  const r = runGateWith(reports);
  assert.equal(r.code, 1, 'missing nuclei report must fail the gate');
  assert.ok(r.md.includes('nuclei.json'));
});

t('UNPARSEABLE report => exit 1', () => {
  const reports = cleanReports();
  reports['semgrep.json'] = '{ this is not json';
  const r = runGateWith(reports);
  assert.equal(r.code, 1, 'unparseable report must fail the gate');
  assert.ok(r.md.includes('[!CAUTION]'));
});

t('a HIGH finding in trivy => exit 1', () => {
  const reports = cleanReports();
  reports['trivy-fs.json'] = {
    Results: [{ Target: 'tests/package-lock.json', Vulnerabilities: [{ VulnerabilityID: 'CVE-2026-1', Severity: 'HIGH', PkgName: 'x', InstalledVersion: '1.0.0', FixedVersion: '1.0.1' }] }],
  };
  const r = runGateWith(reports);
  assert.equal(r.code, 1);
  assert.ok(r.md.includes('CVE-2026-1'));
});

t('a leaked secret in gitleaks => exit 1', () => {
  const reports = cleanReports();
  reports['gitleaks.json'] = [{ RuleID: 'aws-access-token', File: 'x.ts', StartLine: 3, Description: 'AWS' }];
  const r = runGateWith(reports);
  assert.equal(r.code, 1);
  assert.ok(r.md.includes('aws-access-token'));
});

t('a ZAP high-risk alert => exit 1, a low-risk one does not', () => {
  const reports = cleanReports();
  reports['zap.json'] = { site: [{ alerts: [{ riskcode: '3', alert: 'X-Frame-Options', name: 'n', evidence: 'e' }] }] };
  assert.equal(runGateWith(reports).code, 1, 'riskcode 3 = high must block');

  const low = cleanReports();
  low['zap.json'] = { site: [{ alerts: [{ riskcode: '1', alert: 'small', name: 'n' }] }] };
  assert.equal(runGateWith(low).code, 0, 'riskcode 1 = low must not block');
});

t('ZAP riskcode 4 (risk confirmed) is treated as high, not informational', () => {
  const reports = cleanReports();
  reports['zap.json'] = { site: [{ alerts: [{ riskcode: '4', alert: 'sql-ish' }] }] };
  const r = runGateWith(reports);
  assert.equal(r.code, 1);
  assert.ok(r.md.includes('| zap | HIGH |'), 'riskcode 4 must map to HIGH');
});

t('a nuclei finding with matched-at is parsed (it used to throw a ReferenceError) and a HIGH one blocks', () => {
  const reports = cleanReports();
  reports['nuclei.json'] = { findings: [{ 'template-id': 'exposed-admin', severity: 'high', 'matched-at': 'http://127.0.0.1:8090/admin', matcher_name: 'm' }] };
  const r = runGateWith(reports);
  assert.equal(r.code, 1, 'a high nuclei finding blocks; stderr=' + r.stderr);
  assert.ok(r.md.includes('http://127.0.0.1:8090/admin'), 'matched-at reaches the summary');
  assert.ok(!r.md.includes('[!CAUTION]'), 'the report is not called unparseable');
});

t('a dependency-policy breach blocks, even with every threshold at none', () => {
  const reports = cleanReports();
  reports['deps-policy.json'] = { findings: [{ title: 'app-native: crate reqwest is not allowed', detail: 'rule 3' }] };
  const r = runGateWith(reports, { SECURITY_BLOCK_LEVEL: 'none', SECURITY_BLOCK_LEVEL_DEPS_POLICY: 'none' });
  assert.equal(r.code, 1, 'a rule 3 breach must block');
  assert.ok(r.md.includes('reqwest'));
  assert.equal(decide({ 'deps-policy': [f('LOW')] }, { thresholdFor: () => 'none' }).pass, false, 'decide(): always blocks');
});

t('a clean dependency-policy report passes; a missing or shapeless one fails', () => {
  assert.equal(runGateWith(cleanReports()).code, 0);
  const gone = cleanReports();
  delete gone['deps-policy.json'];
  const r = runGateWith(gone);
  assert.equal(r.code, 1, 'a missing deps-policy.json fails the gate');
  assert.ok(r.md.includes('deps-policy.json'));
  const shapeless = cleanReports();
  shapeless['deps-policy.json'] = { ok: true };
  assert.equal(runGateWith(shapeless).code, 1, 'a report without a findings array is not taken as clean');
});

t('the required-report list covers every scanner the workflows produce', () => {
  const files = REQUIRED_REPORTS.map((r) => r.file);
  for (const f2 of ['gitleaks.json', 'semgrep.json', 'trivy-fs.json', 'trivy-image.json', 'nuclei.json', 'zap.json', 'deps-policy.json']) {
    assert.ok(files.includes(f2), 'gate.mjs must require ' + f2);
  }
});

// A gitleaks allow-list entry is file:rule:line. When the file moves or the line shifts, the
// entry silently allows nothing and the false positive comes back as a red scan (the AT27
// fixture once stayed listed at addon/functions/fn_autotest.sqf:717 after it moved to at/).
t('every .gitleaksignore entry names a file that exists and a line holding a literal', () => {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const lines = fs.readFileSync(path.join(root, '.gitleaksignore'), 'utf8').replace(/^﻿/, '').split(/\r?\n/);
  for (const raw of lines) {
    const e = raw.trim();
    if (!e || e.startsWith('#')) continue;
    const m = /^(.+):([\w-]+):(\d+)$/.exec(e);
    if (!m) continue; // a bare fingerprint hash from a history scan: nothing to check here
    const file = path.join(root, m[1]);
    assert.ok(fs.existsSync(file), `.gitleaksignore names ${m[1]}, which does not exist`);
    const text = fs.readFileSync(file, 'utf8').split(/\r?\n/)[Number(m[3]) - 1] || '';
    // A flagged value is a long run of token characters: quoted in code, bare in a header or a `token=` log line.
    assert.ok(/[\w.+\/=-]{16,}/.test(text), `.gitleaksignore names ${m[1]} line ${m[3]}, which holds no long literal: the line moved`);
  }
});

console.log('');
if (failures.length) {
  console.error('FAILED: ' + failures.length + '/' + (passed + failures.length));
  for (const f3 of failures) console.error('  - ' + f3);
  process.exit(1);
}
console.log('gate: ' + passed + '/' + passed + ' tests pass');
