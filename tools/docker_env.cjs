'use strict';
// Create deploy/.env from deploy/.env.example with a random admin token, only when it
// does not exist. Never overwrites. Shared by tools/docker_up.sh and tools/docker_up.bat.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const d = path.join(__dirname, '..', 'deploy');
const target = path.join(d, '.env');
if (fs.existsSync(target)) process.exit(0);
const token = crypto.randomBytes(24).toString('hex');
const text = fs.readFileSync(path.join(d, '.env.example'), 'utf8').replace(/^EEM_ADMIN_TOKEN=.*$/m, 'EEM_ADMIN_TOKEN=' + token);
fs.writeFileSync(target, text, { mode: 0o600 });
console.log('[EEM] created deploy/.env with a new admin token (keep it private).');
