# Install the server on Linux

The Linux side is the **server** only (Arma and the mod are Windows). Two builds are inside:

- `linux/eem-server` : standalone binary, no Node needed (x64).
- `linux/server-js/eem-server.js` : plain JS bundle, needs Node.js >= 22.18.

## No sudo (per user)

```
chmod +x linux/*.sh linux/eem-server      # only if your unzip lost the executable bits
linux/install.sh --user
```

Installs to `~/.local/share/eem`, config and `admin.token` in `~/.config/eem`, data in
`~/.local/share/eem/data`, a `systemd --user` unit, and a link `~/.local/bin/eem-server`.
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
