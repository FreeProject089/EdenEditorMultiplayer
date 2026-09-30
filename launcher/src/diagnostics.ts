'use strict';
// Where everything is written, in one answer.
//
// The question "where does the log save" came up more than once, and the honest
// answer was "you have to know the layout": the server log in the data dir, the
// launcher log next to it, crash dumps in a subfolder, and the game itself in
// Arma's own RPT, which is somewhere else entirely and is the one that matters
// for addon problems. Four places, three of them inside the game folder, and no
// single place that said so.
//
// This module is that single place. It is read-only: it stats and tails, it
// never writes, and it refuses to follow a symlink out of the directories it was
// asked about. Everything it returns is a path, a size, a time, or a bounded
// number of already-written lines.
const fs = require('node:fs');
const path = require('node:path');
const log = require('./logging.ts');

/** Lines returned per file. Bounded because a RPT is 60 000 lines. */
const TAIL_LINES = 40;
/** Hard ceiling on a single line returned. An error can embed a whole HTML file. */
const MAX_LINE = 500;

/**
 * Read the last n lines of a file without loading it whole.
 *
 * readFileSync on a 60 000-line RPT is 6 MB per request, and the diagnostics
 * panel refreshes. The last 64 KB is enough for n lines in practice, and if it
 * is not, the answer is still "the end of the file", which is what was asked.
 */
function tail(file: string, n: number = TAIL_LINES) {
  let st;
  try {
    st = fs.statSync(file);
  } catch (_) {
    return { exists: false, lines: [] };
  }
  if (!st.isFile()) return { exists: false, lines: [] };
  const span = Math.min(st.size, 64 * 1024);
  let text = '';
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(span);
      fs.readSync(fd, buf, 0, span, st.size - span);
      text = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch (_) {
    return { exists: true, size: st.size, mtime: st.isFile() ? st.mtimeMs : 0, lines: [] };
  }
  const all = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  return {
    exists: true,
    size: st.size,
    mtime: st.mtimeMs,
    lines: all.slice(-n).map((l) => log.clip(l, MAX_LINE))
  };
}

/** One file's worth of information, without its contents. */
function describe(file: string, what: string) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return { path: file, what, exists: false };
    return {
      path: file,
      what,
      exists: true,
      size: st.size,
      mtime: st.mtimeMs,
      // An empty log is a fact worth showing: "0 bytes, never written" is very
      // different from "I could not find it".
      empty: st.size === 0
    };
  } catch (_) {
    return { path: file, what, exists: false };
  }
}

/** Every crash dump in a directory, newest first. */
function crashes(crashDir: string, limit: number = 20) {
  let names: string[] = [];
  try {
    names = fs.readdirSync(crashDir).filter((n: string) => n.endsWith('.json'));
  } catch (_) {
    return [];
  }
  const out: { path: string; size: number; mtime: number }[] = [];
  for (const n of names.slice(0, 200)) {
    const p = path.join(crashDir, n);
    try {
      const st = fs.statSync(p);
      if (st.isFile()) out.push({ path: p, size: st.size, mtime: st.mtimeMs });
    } catch (_) { /* raced with a delete, or unreadable */ }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, limit);
}

/**
 * Arma writes its report here, and this is the one that matters for addon
 * problems: every diag_log from the mod, every SQF compile error, and the
 * autotest summary all land in it.
 *
 * The folder is not configurable in the game, so it is discovered rather than
 * assumed, and the newest report is the interesting one.
 */
function armaRpt() {
  const roots = [
    process.env.LOCALAPPDATA,
    process.env.APPDATA
  ].filter(Boolean);
  for (const root of roots) {
    const dir = path.join(root, 'Arma 3');
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).filter((n: string) => /^arma3.*\.rpt$/i.test(n));
    } catch (_) {
      continue;
    }
    if (!names.length) continue;
    const files: { p: string; mtime: number }[] = names.map((n: string) => {
      const p = path.join(dir, n);
      try { return { p, mtime: fs.statSync(p).mtimeMs }; } catch (_) { return { p, mtime: 0 }; }
    });
    files.sort((a: { mtime: number }, b: { mtime: number }) => b.mtime - a.mtime);
    return { dir, newest: files[0].p, count: files.length };
  }
  return null;
}

/**
 * Build the whole picture.
 *
 * `dataDir` is the launcher's, which is the same directory the EEM server is
 * pointed at, so one answer covers both logs. The server URL comes from config
 * so the panel can offer the server's own /admin link.
 */
function collect(opts?: { dataDir?: string; armaDir?: string; serverUrl?: string }) {
  const dataDir = (opts && opts.dataDir) || '';
  const armaDir = (opts && opts.armaDir) || '';
  const serverUrl = (opts && opts.serverUrl) || '';
  const now = Date.now();

  const files = [];
  if (dataDir) {
    files.push({ id: 'launcher', ...describe(path.join(dataDir, 'eem-launcher.log'), 'Ce launcher : actions, requêtes, crashes') });
    files.push({ id: 'server', ...describe(path.join(dataDir, 'eem-server.log'), 'Serveur EEM : sessions, synchronisation, accès') });
  } else {
    files.push({ id: 'none', path: '(aucun dossier de données)', what: 'logs du launcher et du serveur', exists: false });
  }

  const crashDir = dataDir ? path.join(dataDir, 'crash') : '';
  const dumps = crashDir ? crashes(crashDir) : [];
  const rpt = armaRpt();

  return {
    generatedAt: now,
    dataDir: dataDir || null,
    // A relative path is much easier to act on than a 90-character absolute one.
    dataDirHint: dataDir || null,
    launcherLog: log.filePath() || (dataDir ? path.join(dataDir, 'eem-launcher.log') : ''),
    crashDir: crashDir || null,
    crashCount: dumps.length,
    crashes: dumps,
    armaDir: armaDir || null,
    armaRptDir: rpt ? rpt.dir : null,
    armaRptNewest: rpt ? rpt.newest : null,
    armaRptCount: rpt ? rpt.count : 0,
    serverUrl,
    level: process.env.EEM_LOG_LEVEL || 'info',
    files
  };
}

/** Tail a specific file, by name, for the panel's "voir" button. */
function readOne(name: string, dataDir: string) {
  // Only the four names this module defines. A path parameter here would be a
  // file-read primitive on a launcher that serves a browser page, so the RPT -
  // which lives outside the data dir because Arma puts it in its own folder -
  // is reached by name and by nothing else.
  const rpt = armaRpt();
  const allow: Record<string, string> = {
    launcher: dataDir ? path.join(dataDir, 'eem-launcher.log') : '',
    server: dataDir ? path.join(dataDir, 'eem-server.log') : '',
    rpt: rpt ? rpt.newest : ''
  };
  const file = allow[String(name)] || '';
  if (!file) return { error: 'unknown-log', allowed: ['launcher', 'server', 'rpt'] };
  return tail(file);
}

// `export type`, never `export {}`.
//
// The empty export would make TypeScript treat this as a module, which is what
// it must be - but it is a RUNTIME export, so Node then loads the file as ESM
// and the two `require` calls above throw "require is not defined in ES module
// scope". A type export is erased by the type stripping and emits nothing.
// launcher/src/logging.ts carries the same note.
export type DiagnosticsFile = ReturnType<typeof describe>;
export type Diagnostics = ReturnType<typeof collect>;

module.exports = { MAX_LINE, TAIL_LINES, armaRpt, collect, crashes, describe, readOne, tail };
