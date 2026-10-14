#!/bin/sh
# Run the EEM server in the foreground (Linux, Node >= 22.18, or the eem-server-linux-x64 binary).
#   ./start.sh                 uses ./eem-server.json, created on first run (with a random admin.token)
#   EEM_HOME=/srv/eem ./start.sh
# Never share admin.token. Open TCP 8090 for players.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
home=${EEM_HOME:-$here}
mkdir -p "$home"
cfg=$home/eem-server.json
tok=$home/admin.token
if [ ! -f "$cfg" ]; then
  cp "$here/eem-server.example.json" "$cfg"
  echo "[EEM] created $cfg"
fi
if [ ! -f "$tok" ]; then
  (umask 077; head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$tok"; echo >> "$tok")
  echo "[EEM] created $tok (keep it private, you need it to create sessions)"
fi
if [ -x "$here/eem-server-linux-x64" ]; then
  exec "$here/eem-server-linux-x64" --config "$cfg" "$@"
fi
if ! command -v node >/dev/null 2>&1; then
  echo "[EEM] node not found: install Node.js >= 22.18 or use the eem-server-linux-x64 binary" >&2
  exit 2
fi
exec node "$here/eem-server.js" --config "$cfg" "$@"
