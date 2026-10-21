#!/bin/sh
# Run the EEM server in the foreground.
#   ./start.sh                  config and admin.token live next to this script (created on first run)
#   ./start.sh --port 9000      any eem-server option is passed through
#   EEM_HOME=/srv/eem ./start.sh
# After install.sh, install.env (next to this script) points EEM_HOME and EEM_DATA at the installed locations.
# Never share admin.token. Open TCP 8090 for players.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck disable=SC1091
[ -f "$here/install.env" ] && . "$here/install.env"
home=${EEM_HOME:-$here}
[ -n "${EEM_DATA:-}" ] && export EEM_DATA
mkdir -p "$home"
cfg=$home/eem-server.json
tok=$home/admin.token
example=$here/eem-server.example.json
[ -f "$example" ] || example=$here/server-js/eem-server.example.json
if [ ! -f "$cfg" ]; then
  cp "$example" "$cfg"
  echo "[EEM] created $cfg"
fi
if [ ! -f "$tok" ]; then
  (umask 077; head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$tok"; echo >> "$tok")
  echo "[EEM] created $tok (keep it private, you need it to create sessions)"
fi
if [ -x "$here/eem-server" ]; then
  exec "$here/eem-server" --config "$cfg" "$@"
fi
js=$here/eem-server.js
[ -f "$js" ] || js=$here/server-js/eem-server.js
if ! command -v node >/dev/null 2>&1; then
  echo "[EEM] no eem-server binary here and node not found: install Node.js >= 22.18" >&2
  exit 2
fi
exec node "$js" --config "$cfg" "$@"
