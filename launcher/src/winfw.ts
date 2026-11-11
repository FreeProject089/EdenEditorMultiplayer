'use strict';
// Windows Firewall, the way Windows itself does it.
//
// EEM adds NO firewall rule and never elevates. When the managed LAN server (the program in `exe`, listening on
// 0.0.0.0) starts for the first time, Windows Defender Firewall shows its own "Allow access" dialog; the person
// clicks Allow access, and Windows writes the rule. This module only does two harmless things around that:
//
//   * a READ-ONLY look at the rule store, to explain a missing dialog (clicking Cancel once makes Windows write a
//     BLOCK rule, and a block rule suppresses the dialog from then on);
//   * opening Windows' own settings page ("Allow an app through Windows Firewall") so the person can fix it there.
//
// No netsh, no PowerShell, no cmd. The rule store is read with reg.exe (a console program, started hidden) because
// Node has no registry API; the settings page is opened with control.exe (a GUI program).
import type { ExecFileOptions } from 'child_process';

const RULES_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\SharedAccess\\Parameters\\FirewallPolicy\\FirewallRules';
type Verdict = 'allowed' | 'blocked' | 'absent' | 'unknown';

/**
 * Judge `reg query` output. Each value looks like
 *   {GUID}    REG_SZ    v2.31|Action=Block|Active=TRUE|Dir=In|Protocol=6|Profile=Public|App=C:\x\node.exe|Name=node.exe|
 * Only an INBOUND, ACTIVE, TCP-or-any rule that names the program (or, with no program, the local port) counts.
 * A block rule wins over an allow rule, as in Windows. A path that cannot be matched gives 'absent', never 'blocked':
 * a wrong "blocked" would send the person to fix something that is not broken.
 */
function judge(text: string, exe: string, port: number): Verdict {
  if (!text) return 'unknown';
  const want = exe.toLowerCase();
  let allow = false;
  let block = false;
  let sawRule = false;
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('REG_SZ');
    if (i < 0) continue;
    const body = line.slice(i + 6).trim();
    if (!/^v\d+\.\d+\|/.test(body)) continue;
    sawRule = true;
    const f: Record<string, string> = {};
    for (const part of body.split('|').slice(1)) {
      const eq = part.indexOf('=');
      if (eq > 0) { const k = part.slice(0, eq); if (!(k in f)) f[k] = part.slice(eq + 1); }
    }
    if ((f.Dir || '').toLowerCase() !== 'in' || (f.Active || '').toUpperCase() !== 'TRUE') continue;
    const proto = f.Protocol || '';
    if (proto !== '' && proto !== '6' && proto !== '256') continue;
    const app = (f.App || '').toLowerCase();
    let hit = false;
    if (app) hit = app === want;
    else hit = (f.LPort || '') === String(port);
    if (!hit) continue;
    if ((f.Action || '').toLowerCase() === 'block') block = true; else allow = true;
  }
  if (!sawRule) return 'unknown';
  return block ? 'blocked' : allow ? 'allowed' : 'absent';
}

function queryRules(): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const cp = require('child_process') as typeof import('child_process');
      const o: ExecFileOptions = { windowsHide: true, timeout: 15000, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 };
      cp.execFile('reg.exe', ['query', RULES_KEY], o, (err, out) => resolve(err ? null : String(out)));
    } catch (_) { resolve(null); }
  });
}

async function check(port: number, exe: string): Promise<Verdict> {
  if (process.platform !== 'win32') return 'unknown';
  return judge((await queryRules()) || '', exe, port);
}

/** Opens Windows' own "Allow an app through Windows Firewall" page. Fixed argv; nothing from a request. */
function openUi(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const cp = require('child_process') as typeof import('child_process');
    const run = (args: string[]): void => { const c = cp.spawn('control.exe', args, { detached: true, stdio: 'ignore', shell: false }); c.on('error', () => { /* no such program */ }); c.unref(); };
    run(['/name', 'Microsoft.WindowsFirewall', '/page', 'pageConfigureApps']);
    return true;
  } catch (_) { return false; }
}

module.exports = { judge, check, openUi, RULES_KEY };
