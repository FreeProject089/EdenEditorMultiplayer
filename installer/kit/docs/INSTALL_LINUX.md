# Install the server on Linux

This page installs the **server** (the app is at the end). Both programs are static x64 binaries, nothing else to
install:

- `linux/eem-server` : the server.
- `linux/eem` : the command line (`eem status`, `eem token`, ...).

## No sudo (per user)

```
chmod +x linux/*.sh linux/eem-server linux/eem   # only if your unzip lost the executable bits
linux/install.sh --user
```

Installs to `~/.local/share/eem`, config and `admin.token` in `~/.config/eem`, data in
`~/.local/share/eem/data`, a `systemd --user` unit, and the links `~/.local/bin/eem-server` and `~/.local/bin/eem`.
Without systemd (containers, WSL1), it says so: use `~/.local/share/eem/start.sh`.
Keep a user service running after logout: `loginctl enable-linger $USER`.

## System (sudo)

```
sudo linux/install.sh
```

`/opt/eem`, config `/etc/eem`, data `/var/lib/eem`, system user `eem`, unit
`/etc/systemd/system/eem-server.service`, started and enabled.

Options: `--prefix DIR`, `--no-service`, `--no-start`.

## Run without installing

```
linux/start.sh                 # foreground; creates eem-server.json and admin.token next to it
linux/start.sh --port 9000
```

## Check, logs, stop

```
curl http://127.0.0.1:8090/v1/health
systemctl --user status eem-server        # or: sudo systemctl status eem-server
journalctl --user -u eem-server -f        # or: sudo journalctl -u eem-server -f
```

## Uninstall

```
~/.local/share/eem/uninstall.sh --user    # keeps config and data
sudo /opt/eem/uninstall.sh --purge        # also deletes config and data
```

Open TCP 8090 for players (`sudo ufw allow 8090/tcp`). See SERVER.md for the token and tunnels.

## The EEM app on Linux

The app ships on its own: `linux/eem-app-<version>-linux-x64.tar.gz` holds the app (`eem-app`), the server and the
command line. It runs and manages your EEM server; start Arma 3 from Steam (Proton), the app does not start it on
Linux yet. The internet tunnel is Windows only.

```sh
tar -xzf linux/eem-app-*-linux-x64.tar.gz && cd eem-app-*-linux-x64
./install-app.sh                              # ~/.local/share/eem-app, ~/.local/bin/eem-app, menu entry "EEM"
~/.local/share/eem-app/uninstall-app.sh       # keeps your settings (~/.local/share/EEM, ~/.config/eem)
```

Needs glibc 2.31 or newer (Ubuntu 20.04, Debian 11, Fedora 32 and later) and a Wayland or X11 desktop with OpenGL.

## ARM (Raspberry Pi, ARM server)

When the release has a `linux-arm64/` folder, its `eem-server` and `eem` are the same static programs for aarch64:
copy them over `linux/eem-server` and `linux/eem`, then follow the steps above.
