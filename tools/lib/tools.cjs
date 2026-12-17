'use strict';
// Locate (and, where allowed, fetch) the BUILD-time tools. Nothing here is used at runtime.
// Cache folder: ~/.eem-tools (current user only, no admin, outside the repository).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const cacheDir = process.env.EEM_TOOLS || path.join(os.homedir(), '.eem-tools');
const isWin = process.platform === 'win32';

function onPath(name) {
  const r = spawnSync(isWin ? 'where.exe' : 'which', [name], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  return r.stdout.split(/\r?\n/).find((l) => l.trim()) || null;
}

function findMakensis() {
  const c = [];
  if (process.env.NSIS_HOME) c.push(path.join(process.env.NSIS_HOME, 'makensis.exe'));
  const p = onPath('makensis'); if (p) c.push(p);
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) {
    if (base) c.push(path.join(base, 'NSIS', 'makensis.exe'));
  }
  const scoop = path.join(os.homedir(), 'scoop', 'apps', 'nsis', 'current', 'makensis.exe'); c.push(scoop);
  if (process.env.ChocolateyInstall) c.push(path.join(process.env.ChocolateyInstall, 'lib', 'nsis', 'tools', 'makensis.exe'));
  try { for (const d of fs.readdirSync(cacheDir)) if (/^nsis-/.test(d)) c.push(path.join(cacheDir, d, 'makensis.exe')); } catch (_) { /* no cache */ }
  return c.find((f) => f && fs.existsSync(f)) || null;
}

function findWix() {
  const c = [];
  const p = onPath('wix'); if (p) c.push(p);
  c.push(path.join(os.homedir(), '.dotnet', 'tools', 'wix.exe'));
  return c.find((f) => f && fs.existsSync(f)) || null;
}

function download(url, dest, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
        res.resume(); return resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('GET ' + url + ' -> ' + res.statusCode)); }
      const f = fs.createWriteStream(dest);
      res.pipe(f);
      f.on('finish', () => f.close(() => resolve(dest)));
      f.on('error', reject);
    }).on('error', reject);
  });
}
const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

/** postject, installed in the cache (build-time only; the repository has no npm dependency for it). */
function ensurePostject() {
  const dir = path.join(cacheDir, 'postject');
  const bin = path.join(dir, 'node_modules', 'postject', 'dist', 'cli.js');
  if (fs.existsSync(bin)) return bin;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"eem-build-cache","private":true}\n');
  const r = spawnSync(isWin ? 'cmd.exe' : 'npm', (isWin ? ['/d', '/s', '/c', 'npm', 'install'] : ['install']).concat(['--no-audit', '--no-fund', 'postject@1.0.0-alpha.6']), { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(bin)) throw new Error('could not install postject into ' + dir + ' (npm install postject@1.0.0-alpha.6)');
  return bin;
}

/** The official Linux x64 node binary of the SAME version as the running node, checked against nodejs.org's SHASUMS256. */
async function ensureLinuxNode() {
  const v = process.versions.node;
  const out = path.join(cacheDir, 'node-v' + v + '-linux-x64');
  if (fs.existsSync(out)) return out;
  fs.mkdirSync(cacheDir, { recursive: true });
  const base = 'https://nodejs.org/dist/v' + v + '/';
  const tarName = 'node-v' + v + '-linux-x64.tar.xz';
  const work = fs.mkdtempSync(path.join(cacheDir, 'dl-'));
  await download(base + 'SHASUMS256.txt', path.join(work, 'SHASUMS256.txt'));
  await download(base + tarName, path.join(work, tarName));
  const line = fs.readFileSync(path.join(work, 'SHASUMS256.txt'), 'utf8').split('\n').find((l) => l.endsWith('  ' + tarName));
  if (!line) throw new Error(tarName + ' is not in SHASUMS256.txt');
  if (line.split(/\s+/)[0] !== sha256(path.join(work, tarName))) throw new Error('SHA-256 mismatch for ' + tarName);
  const tarExe = isWin ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const x = spawnSync(tarExe, ['-xf', tarName, '-C', work, 'node-v' + v + '-linux-x64/bin/node'], { cwd: work, stdio: 'inherit' });
  const got = path.join(work, 'node-v' + v + '-linux-x64', 'bin', 'node');
  if (x.status !== 0 || !fs.existsSync(got)) throw new Error('could not extract bin/node from ' + tarName);
  fs.copyFileSync(got, out);
  fs.rmSync(work, { recursive: true, force: true });
  return out;
}

module.exports = { cacheDir, findMakensis, findWix, ensurePostject, ensureLinuxNode, sha256, onPath };
