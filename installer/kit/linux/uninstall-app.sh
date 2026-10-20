#!/bin/sh
# Remove what install-app.sh installed (the app, its menu entry and desktop shortcut). Keeps your data
# (~/.local/share/EEM, sessions, settings). Run from anywhere: ./uninstall-app.sh [--prefix DIR]
set -eu
: "${HOME:?HOME is not set}"
prefix=${XDG_DATA_HOME:-$HOME/.local/share}/../opt/eem
[ "${1:-}" = "--prefix" ] && prefix=$2
manifest=$prefix/install.manifest
pkill -x eem 2>/dev/null || true
if [ -f "$manifest" ]; then
  while IFS= read -r f; do [ -n "$f" ] && rm -f "$f"; done < "$manifest"
  rm -f "$manifest"
  rmdir "$prefix" 2>/dev/null || true
  echo "[EEM] app removed (your data in ~/.local/share/EEM was kept)"
else
  echo "[EEM] nothing to remove: $manifest is missing" >&2
fi
