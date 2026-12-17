#!/bin/sh
# Install the EEM app on Linux, for this user only (no sudo, nothing outside $HOME).
#   ./install-app.sh [--prefix DIR] [--no-menu] [--help]
# Puts eem-app, eem-server and eem (the command line) in ~/.local/share/eem-app, a link ~/.local/bin/eem-app,
# the icon, and a menu entry (~/.local/share/applications/eem.desktop). Uninstall: ./uninstall-app.sh
# The app starts the eem-server next to it. Your settings and sessions (~/.local/share/EEM, ~/.config/eem) are
# never touched, here or by the uninstaller.
# Separate from install.sh (the headless server with a systemd unit): the two do not share a file.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
prefix=; menu=1
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) prefix=$2; shift ;;
    --no-menu) menu=0 ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done
: "${HOME:?HOME is not set}"
share=${XDG_DATA_HOME:-$HOME/.local/share}
prefix=${prefix:-$share/eem-app}
for f in eem-app eem-server eem; do
  [ -f "$here/$f" ] || { echo "[EEM] $here/$f not found: extract the whole tar.gz first" >&2; exit 2; }
done
mkdir -p "$prefix"
prefix=$(cd "$prefix" && pwd)
# Copy then rename: a running copy keeps its old file open, and a rename over it is allowed where a
# write into it is not ("Text file busy"). The running app is left alone; the next start is the new one.
for f in eem-app eem-server eem; do
  cp -f "$here/$f" "$prefix/.$f.new" && chmod 755 "$prefix/.$f.new" && mv -f "$prefix/.$f.new" "$prefix/$f"
done
cp -f "$here/uninstall-app.sh" "$prefix/uninstall-app.sh"; chmod 755 "$prefix/uninstall-app.sh"
[ -f "$here/eem.png" ] && cp -f "$here/eem.png" "$prefix/eem.png"
bindir=$HOME/.local/bin
mkdir -p "$bindir"
ln -sf "$prefix/eem-app" "$bindir/eem-app"

# What uninstall-app.sh removes, one path per line, and nothing else. An earlier install's lines are kept:
# a reinstall with --no-menu must not forget the menu entry the first one made.
manifest=$prefix/install.manifest
list=$prefix/.install.manifest.new
{ [ -f "$manifest" ] && cat "$manifest"; printf '%s\n' "$prefix/eem-app" "$prefix/eem-server" "$prefix/eem" "$prefix/eem.png" "$prefix/uninstall-app.sh" "$bindir/eem-app"; } > "$list"

if [ "$menu" = 1 ]; then
  icons=$share/icons/hicolor/256x256/apps
  if [ -f "$prefix/eem.png" ]; then
    mkdir -p "$icons"; cp -f "$prefix/eem.png" "$icons/eem.png"; echo "$icons/eem.png" >> "$list"
  fi
  apps=$share/applications
  mkdir -p "$apps"
  # StartupWMClass and the file name match the app id the window sets (eem), so the dock groups it.
  cat > "$apps/eem.desktop" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=EEM
GenericName=Eden Editor Multiplayer
Comment=Host and join live Eden editing sessions for Arma 3
Exec="$prefix/eem-app"
Icon=eem
Terminal=false
Categories=Game;Utility;
StartupWMClass=eem
EOF
  echo "$apps/eem.desktop" >> "$list"
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$apps" 2>/dev/null || true
fi
sort -u "$list" > "$manifest" && rm -f "$list"
echo "[EEM] installed: $prefix/eem-app   (run: eem-app, or EEM in your application menu)"
case ":$PATH:" in *":$bindir:"*) ;; *) echo "[EEM] note: $bindir is not in PATH" ;; esac
