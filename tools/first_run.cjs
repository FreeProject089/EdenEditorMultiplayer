'use strict';
// First-run helper for a release folder: creates eem-server.json (from the example)
// and admin.token (random, 24 bytes hex) next to it when they are missing.
// Never overwrites. The token itself is NEVER printed or logged (a console, a CI log or a
// screenshot is not a safe place for it): only the path of the file that holds it.
//   node tools/first_run.cjs [dir]      dir defaults to the folder above tools/
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const dir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const cfg = path.join(dir, 'eem-server.json');
const tok = path.join(dir, 'admin.token');
const example = [path.join(dir, 'eem-server.example.json'), path.join(dir, 'server', 'eem-server.example.json')]
  .find((f) => fs.existsSync(f));

if (!fs.existsSync(cfg)) {
  if (!example) { console.error('[EEM] no eem-server.example.json found in ' + dir); process.exit(2); }
  fs.copyFileSync(example, cfg);
  console.log('[EEM] created ' + cfg);
}
if (!fs.existsSync(tok)) {
  const t = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(tok, t + '\n', { mode: 0o600 });
  console.log('[EEM] created the admin token in ' + tok);
}
console.log('[EEM] admin token: in ' + tok + ' (keep it private; open the file to copy it, it is not shown here)');
