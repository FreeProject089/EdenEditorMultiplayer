#!/bin/sh
# Run the EEM server in the foreground.
#   ./start.sh                  config and admin.token live next to this script (created on first run)
#   ./start.sh --port 9000      any eem-server option is passed through
#   EEM_HOME=/srv/eem ./start.sh
# After install.sh, install.env (next to this script) points EEM_HOME and EEM_DATA at the installed locations.
# Never share admin.token. Open TCP 8090 for players.
set -eu
# install.sh links ~/.local/bin/eem-server (or /usr/local/bin) to this file: follow the link, or "here" would be
# the bin folder and nothing next to it would be found. Plain readlink (no -f): busybox and BSD have it too.
self=$0
while [ -L "$self" ]; do
  l=$(readlink "$self")
  case $l in /*) self=$l ;; *) self=$(dirname "$self")/$l ;; esac
done
here=$(cd "$(dirname "$self")" && pwd)
# shellcheck disable=SC1091
[ -f "$here/install.env" ] && . "$here/install.env"
home=${EEM_HOME:-$here}
[ -n "${EEM_DATA:-}" ] && export EEM_DATA
mkdir -p "$home"
cfg=$home/eem-server.json
tok=$home/admin.token
example=$here/eem-server.example.json
if [ ! -f "$cfg" ]; then
  cp "$example" "$cfg"
  echo "[EEM] created $cfg"
fi
if [ ! -f "$tok" ]; then
  (umask 077; head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$tok"; echo >> "$tok")
  echo "[EEM] created $tok (keep it private, you need it to create sessions)"
fi
if [ ! -x "$here/eem-server" ]; then
  echo "[EEM] $here/eem-server is missing or not executable (chmod 755 it)" >&2
  exit 2
fi
exec "$here/eem-server" --config "$cfg" "$@"
