#!/bin/sh
# Install the EEM APP (launcher UI + server dashboard + session server in one file) on Linux, per user, no sudo.
#   ./install-app.sh [--prefix DIR] [--no-desktop] [--no-menu] [--help]
# Puts the app in ~/.local/opt/eem, a symlink ~/.local/bin/eem, the icon, a menu entry
# (~/.local/share/applications/eem.desktop) and a Desktop shortcut "EEM" (ticked by default, --no-desktop to skip).
# The app opens its window with Chromium / Chrome / Edge in --app mode, or your default browser (xdg-open).
# The headless server stays installable with ./install.sh (systemd). Uninstall: ./uninstall-app.sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
prefix=; desktop=1; menu=1
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix=$2; shift ;;
    --no-desktop) desktop=0 ;;
    --no-menu) menu=0 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done
: "${HOME:?HOME is not set}"
prefix=${prefix:-${XDG_DATA_HOME:-$HOME/.local/share}/../opt/eem}
mkdir -p "$prefix"
prefix=$(cd "$prefix" && pwd)
src=$here/eem
[ -f "$src" ] || src=$here/eem-linux-x64
[ -f "$src" ] || { echo "[EEM] the app binary (eem) is not next to install-app.sh" >&2; exit 2; }
# a running copy keeps serving its old pages (and a busy file cannot be replaced): ask it to leave
pkill -x eem 2>/dev/null || true
cp -f "$src" "$prefix/eem.new" && chmod 755 "$prefix/eem.new" && mv -f "$prefix/eem.new" "$prefix/eem"
icon=
if [ -f "$here/eem.png" ]; then cp -f "$here/eem.png" "$prefix/eem.png"; icon=$prefix/eem.png; fi
bindir=$HOME/.local/bin
mkdir -p "$bindir"; ln -sf "$prefix/eem" "$bindir/eem"
# the browser profile of the app window may hold pages of an older EEM
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/EEM/app-profile/Default/Cache" "${XDG_DATA_HOME:-$HOME/.local/share}/EEM/app-profile/.eem-build" 2>/dev/null || true

desk() {
  cat > "$1" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=EEM
GenericName=Eden Editor Multiplayer
Comment=Real-time collaborative editing for the Arma 3 Eden editor
Exec=$prefix/eem
Icon=${icon:-applications-games}
Terminal=false
Categories=Game;Utility;
StartupWMClass=eem
EOF
  chmod 755 "$1"
}
manifest=$prefix/install.manifest
printf '%s\n' "$prefix/eem" "$prefix/eem.png" "$bindir/eem" > "$manifest"
if [ "$menu" = 1 ]; then
  apps=${XDG_DATA_HOME:-$HOME/.local/share}/applications
  mkdir -p "$apps"; desk "$apps/eem.desktop"; echo "$apps/eem.desktop" >> "$manifest"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" 2>/dev/null || true
fi
if [ "$desktop" = 1 ]; then
  d=$HOME/Desktop
  command -v xdg-user-dir >/dev/null 2>&1 && d=$(xdg-user-dir DESKTOP 2>/dev/null || echo "$d")
  if [ -d "$d" ]; then
    desk "$d/EEM.desktop"; echo "$d/EEM.desktop" >> "$manifest"
    # GNOME asks once before it trusts a launcher on the desktop
    command -v gio >/dev/null 2>&1 && gio set "$d/EEM.desktop" metadata::trusted true 2>/dev/null || true
    echo "[EEM] desktop shortcut: $d/EEM.desktop"
  else
    echo "[EEM] no Desktop folder ($d): shortcut skipped" >&2
  fi
fi
echo "[EEM] installed: $prefix/eem   (run: eem, or the EEM entry in your application menu)"
case ":$PATH:" in *":$bindir:"*) ;; *) echo "[EEM] note: $bindir is not in PATH" ;; esac
