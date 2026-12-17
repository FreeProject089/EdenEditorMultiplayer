#!/bin/sh
# Reverses install.sh: stops and removes the service, the program folder and the eem-server link.
# Keeps the config, admin.token and the session data unless --purge is given.
#   ./uninstall.sh [--user] [--prefix DIR] [--purge]
set -eu
mode=system; prefix=; purge=0
while [ $# -gt 0 ]; do
  case "$1" in
    --user) mode=user ;;
    --prefix) prefix=$2; shift ;;
    --purge) purge=1 ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done
if [ -z "$prefix" ]; then
  if [ "$mode" = user ]; then prefix=${XDG_DATA_HOME:-$HOME/.local/share}/eem; else prefix=/opt/eem; fi
fi
man=$prefix/install.manifest
[ -f "$man" ] || { echo "[EEM] $man not found: nothing to uninstall (wrong --user / --prefix?)" >&2; exit 1; }
get() { sed -n "s/^$1=//p" "$man"; }
MODE=$(get MODE); CONF=$(get CONF); DATA=$(get DATA); UNIT=$(get UNIT); BINLINK=$(get BINLINK); CLILINK=$(get CLILINK)
if [ "$MODE" = user ]; then sc="systemctl --user"; else sc="systemctl"; [ "$(id -u)" = 0 ] || { echo "[EEM] run with sudo" >&2; exit 1; }; fi
if [ -n "$UNIT" ] && [ -f "$UNIT" ]; then
  if command -v systemctl >/dev/null 2>&1; then
    $sc disable --now eem-server >/dev/null 2>&1 || true
  fi
  rm -f "$UNIT"
  command -v systemctl >/dev/null 2>&1 && $sc daemon-reload >/dev/null 2>&1 || true
  echo "[EEM] removed $UNIT"
fi
[ -L "$BINLINK" ] && rm -f "$BINLINK"
if [ -n "$CLILINK" ] && [ -L "$CLILINK" ]; then rm -f "$CLILINK"; fi
if [ "$purge" = 1 ]; then
  rm -rf "$CONF" "$DATA"
  echo "[EEM] removed $CONF and $DATA"
else
  echo "[EEM] kept $CONF and $DATA (add --purge to delete them)"
fi
# the program folder last: this script may live in it
for f in eem-server eem eem-server.js eem-server.example.json start.sh install.env install.manifest; do rm -f "$prefix/$f"; done
rm -f "$prefix/uninstall.sh"
rmdir "$prefix" 2>/dev/null || true
echo "[EEM] uninstalled"
