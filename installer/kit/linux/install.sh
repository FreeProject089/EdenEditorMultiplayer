#!/bin/sh
# Install the EEM server on Linux.
#   ./install.sh --user          no sudo: ~/.local/share/eem, config ~/.config/eem, systemd --user unit
#   sudo ./install.sh            system: /opt/eem, config /etc/eem, data /var/lib/eem, user "eem", systemd unit
# Options:
#   --prefix DIR     program folder (default depends on the mode)
#   --no-service     do not create or enable a systemd unit
#   --no-start       create the unit but do not enable --now
#   --help
# Uses the standalone ./eem-server binary when present (no Node needed), else ./server-js/eem-server.js (Node >= 22.18).
# Writes <prefix>/install.env and <prefix>/install.manifest, which uninstall.sh reads. Never overwrites an existing
# eem-server.json or admin.token.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
mode=system; prefix=; service=1; start=1
while [ $# -gt 0 ]; do
  case "$1" in
    --user) mode=user ;;
    --prefix) prefix=$2; shift ;;
    --no-service) service=0 ;;
    --no-start) start=0 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$mode" = user ]; then
  : "${HOME:?HOME is not set}"
  prefix=${prefix:-${XDG_DATA_HOME:-$HOME/.local/share}/eem}
  conf=${XDG_CONFIG_HOME:-$HOME/.config}/eem
  data=$prefix/data
  unitdir=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
  bindir=$HOME/.local/bin
  sc="systemctl --user"
  wanted=default.target
else
  if [ "$(id -u)" != 0 ]; then
    echo "[EEM] system install needs root: run with sudo, or use --user (no sudo)." >&2
    exit 1
  fi
  prefix=${prefix:-/opt/eem}
  conf=/etc/eem
  data=/var/lib/eem
  unitdir=/etc/systemd/system
  bindir=/usr/local/bin
  sc="systemctl"
  wanted=multi-user.target
  id eem >/dev/null 2>&1 || useradd --system --home-dir "$data" --create-home --shell /usr/sbin/nologin eem
fi

mkdir -p "$prefix" "$conf" "$data" "$bindir"
runner=
if [ -f "$here/eem-server" ]; then
  cp "$here/eem-server" "$prefix/eem-server"; chmod 755 "$prefix/eem-server"
  runner="$prefix/eem-server"
fi
if [ -f "$here/server-js/eem-server.js" ]; then
  cp "$here/server-js/eem-server.js" "$prefix/eem-server.js"
  cp "$here/server-js/eem-server.example.json" "$prefix/eem-server.example.json"
fi
if [ -z "$runner" ]; then
  command -v node >/dev/null 2>&1 || { echo "[EEM] no binary in this folder and node not found" >&2; exit 2; }
  runner="$(command -v node) $prefix/eem-server.js"
fi
cp "$here/start.sh" "$here/uninstall.sh" "$prefix/"
chmod 755 "$prefix/start.sh" "$prefix/uninstall.sh"
cat > "$prefix/install.env" <<ENV
EEM_HOME=$conf
EEM_DATA=$data
ENV
ln -sf "$prefix/start.sh" "$bindir/eem-server"

if [ ! -f "$conf/eem-server.json" ]; then
  # the data directory is absolute, so it does not depend on the working directory
  sed "s#\"dataDir\": \"./data\"#\"dataDir\": \"$data\"#" "$prefix/eem-server.example.json" > "$conf/eem-server.json"
  echo "[EEM] created $conf/eem-server.json"
fi
if [ ! -f "$conf/admin.token" ]; then
  (umask 077; head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$conf/admin.token"; echo >> "$conf/admin.token")
  echo "[EEM] created $conf/admin.token (keep it private)"
fi
if [ "$mode" = system ]; then
  chown -R eem:eem "$data"
  chown root:eem "$conf/admin.token" "$conf/eem-server.json"
  chmod 640 "$conf/admin.token" "$conf/eem-server.json"
fi

unit=
if [ "$service" = 1 ]; then
  mkdir -p "$unitdir"
  unit=$unitdir/eem-server.service
  {
    echo "[Unit]"
    echo "Description=EEM dedicated server"
    echo "After=network-online.target"
    echo "Wants=network-online.target"
    echo ""
    echo "[Service]"
    [ "$mode" = system ] && { echo "User=eem"; echo "Group=eem"; }
    echo "Environment=EEM_DATA=$data"
    echo "ExecStart=$runner --config $conf/eem-server.json"
    echo "Restart=on-failure"
    echo "RestartSec=3"
    echo "TimeoutStopSec=15"
    echo "KillSignal=SIGTERM"
    echo "NoNewPrivileges=true"
    [ "$mode" = system ] && { echo "ProtectSystem=strict"; echo "ProtectHome=true"; echo "PrivateTmp=true"; echo "ReadWritePaths=$data"; }
    echo ""
    echo "[Install]"
    echo "WantedBy=$wanted"
  } > "$unit"
  echo "[EEM] wrote $unit"
  if command -v systemctl >/dev/null 2>&1 && $sc daemon-reload >/dev/null 2>&1; then
    if [ "$start" = 1 ]; then $sc enable --now eem-server && echo "[EEM] service enabled and started" || echo "[EEM] could not start the service; run $prefix/start.sh in the foreground to see why" >&2; fi
  else
    echo "[EEM] systemd is not available here: run $prefix/start.sh instead" >&2
  fi
fi

cat > "$prefix/install.manifest" <<MAN
MODE=$mode
PREFIX=$prefix
CONF=$conf
DATA=$data
UNIT=$unit
BINLINK=$bindir/eem-server
MAN
echo ""
echo "[EEM] installed ($mode). Start in the foreground: $prefix/start.sh   (or: eem-server)"
echo "[EEM] admin token: $conf/admin.token   (never give it to testers)"
echo "[EEM] open TCP 8090 for players; check: curl http://127.0.0.1:8090/v1/health"
