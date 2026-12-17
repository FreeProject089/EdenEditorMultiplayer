#!/bin/sh
# Remove what install-app.sh installed: the files its manifest lists, then its folder if empty.
#   ./uninstall-app.sh [--prefix DIR]
# Keeps your settings and sessions (~/.local/share/EEM, ~/.config/eem). Stops nothing: close the app first,
# or it keeps running from the deleted file until you quit it.
set -eu
: "${HOME:?HOME is not set}"
prefix=${XDG_DATA_HOME:-$HOME/.local/share}/eem-app
if [ "${1:-}" = "--prefix" ]; then prefix=${2:?--prefix needs a folder}; fi
manifest=$prefix/install.manifest
[ -f "$manifest" ] || { echo "[EEM] nothing to remove: $manifest is missing" >&2; exit 1; }
# Only absolute paths, one per line, as install-app.sh wrote them.
while IFS= read -r f; do
  case $f in /*) rm -f "$f" ;; esac
done < "$manifest"
rm -f "$manifest"
rmdir "$prefix" 2>/dev/null || true
apps=${XDG_DATA_HOME:-$HOME/.local/share}/applications
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" 2>/dev/null || true
echo "[EEM] app removed (your settings and sessions were kept)"
