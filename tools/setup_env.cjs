'use strict';
// Create ".env" from ".env.example" with a random admin token, only when it does not exist.
//   node tools/setup_env.cjs            -> <repo>/.env
//   node tools/setup_env.cjs deploy     -> <repo>/deploy/.env   (Docker)
// Never overwrites an existing file. The file is created with mode 600 (Windows ignores it).
// Only the first 4 characters of the token are printed.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

/** Returns { created, file, token } ; token is '' when the file already existed. */
function setupEnv(dir) {
  const target = path.join(dir, '.env');
  if (fs.existsSync(target)) return { created: false, file: target, token: '' };
  const example = path.join(dir, '.env.example');
  if (!fs.existsSync(example)) throw new Error('missing ' + example);
  const token = crypto.randomBytes(24).toString('hex');
  const text = fs.readFileSync(example, 'utf8').replace(/^EEM_ADMIN_TOKEN=.*$/m, () => 'EEM_ADMIN_TOKEN=' + token);
  fs.writeFileSync(target, text, { mode: 0o600 });
  return { created: true, file: target, token };
}

if (require.main === module) {
  const root = path.join(__dirname, '..');
  const sub = process.argv[2] || '';
  if (sub && !/^[A-Za-z0-9_-]+$/.test(sub)) { console.error('[EEM] usage: node tools/setup_env.cjs [deploy]'); process.exit(2); }
  try {
    const r = setupEnv(path.join(root, sub));
    if (r.created) {
      console.log('[EEM] created ' + r.file + ' with a new admin token (' + r.token.slice(0, 4) + '..., 48 characters).');
      console.log('[EEM] it is git-ignored: keep it private. Edit the file to change the other settings.');
    } else {
      console.log('[EEM] ' + r.file + ' already exists: left untouched.');
    }
  } catch (e) {
    console.error('[EEM] ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
}

module.exports = { setupEnv };
