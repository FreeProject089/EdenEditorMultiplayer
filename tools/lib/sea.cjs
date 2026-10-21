'use strict';
// Node Single Executable Application: bundle.js -> blob -> injected into a copy of a node binary.
// Official feature (node --experimental-sea-config) + postject as the injector (build time only).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ensurePostject } = require('./tools.cjs');

const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/** Make the blob with the RUNNING node: it must be the same version as the binary it is injected into. */
/** assets: optional { key: filePath } embedded in the blob (node:sea getAsset). */
function makeBlob(bundleJs, blobOut, assets) {
  const cfg = bundleJs + '.sea.json';
  fs.writeFileSync(cfg, JSON.stringify(Object.assign({ main: bundleJs, output: blobOut, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false }, assets ? { assets } : {})));
  const r = spawnSync(process.execPath, ['--experimental-sea-config', cfg], { encoding: 'utf8' });
  fs.rmSync(cfg, { force: true });
  if (r.status !== 0 || !fs.existsSync(blobOut)) throw new Error('sea blob failed: ' + r.stdout + r.stderr);
}

/** opts.icon: a .ico that replaces Node's icon (Windows only), applied BEFORE the blob is injected. */
function inject(nodeBinary, blob, exeOut, opts) {
  fs.copyFileSync(nodeBinary, exeOut);
  if (opts && opts.icon) require('./peicons.cjs').setIcon(exeOut, opts.icon);
  const r = spawnSync(process.execPath, [ensurePostject(), exeOut, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', FUSE], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('postject failed for ' + path.basename(exeOut) + ': ' + r.stdout + r.stderr);
}

module.exports = { makeBlob, inject };
