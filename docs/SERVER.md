# Running the server

## Ports

| Port | Who | Notes |
|---|---|---|
| TCP 8090 | EEM server (HTTP `/v1/*` and WebSocket share it) | open it for players; change with `--port`, `EEM_PORT` or `"port"` in `eem-server.json` |
| TCP 8181 | the launcher's page | local to the player's PC; never expose it |

## Admin token (EEM_ADMIN_TOKEN)

> Since 0.4.5 a server **without** a token (a `--config` server on loopback) grants admin only to a request that is really local: loopback socket, `Host` `localhost` / `127.0.0.1` / `::1`, and none of the proxy headers (`cf-connecting-ip`, `cf-ray`, `x-forwarded-*`, `forwarded`, `x-real-ip`). A tunnel or reverse proxy on the same PC therefore never gets the admin API, and per-client rate limits use the forwarded `cf-connecting-ip` behind it. Behind a tunnel or proxy, configure a token.

The admin token lets you create sessions and use the admin API (close a session, join codes).
12+ characters. Testers never need it. **You do not have to set it**: the server makes one on its
first start and tells you where it is. In three lines:

1. Do nothing: the server saves a random token to `%LOCALAPPDATA%\EEM\admin.token` (Linux:
   `~/.config/eem/admin.token`, mode 600) and prints only its first 4 characters. The launcher
   finds it there, and its Settings page (Advanced) has Generate, Copy and Open folder buttons.
2. Or choose your own: copy `.env.example` to `.env` (`tools\setup_env.bat` does it with a random
   token) and set `EEM_ADMIN_TOKEN=` there. Docker reads `docker/.env` (`deploy/.env` in the
   repository), same variable.
3. A real environment variable beats everything: `set EEM_ADMIN_TOKEN=...` (cmd),
   `$env:EEM_ADMIN_TOKEN="..."` (PowerShell), `EEM_ADMIN_TOKEN=$(openssl rand -hex 24) linux/start.sh`.

Where the server looks, first match wins: `--admin-token`, the `EEM_ADMIN_TOKEN` variable, a `.env`
(next to `eem-server.exe`, next to the server sources / repository root, then in `%LOCALAPPDATA%\EEM`
or `~/.config/eem`), then `admin.token` in that same EEM folder (created if missing). With a config
file (`--config`, `--dedicated`) the token is yours to provide (`adminToken` / `adminTokenFile`) and
nothing is generated. `EEM_HOME` moves the EEM folder.

| Where the token lives | When |
|---|---|
| the `EEM_ADMIN_TOKEN` variable | you set it |
| `.env` next to the exe, the server, or in the EEM folder | you made one (`tools\setup_env.bat`) |
| `%LOCALAPPDATA%\EEM\admin.token` (Linux `~/.config/eem/admin.token`) | nothing else set: created on first start |
| `docker/.env` (`deploy/.env`) | Docker |
| `admin.token` next to `eem-server.json` | Linux `start.sh` / systemd with a config file |

Logs and the console show only the first 4 characters. Never share it, never commit it.

## Admin console

Admin console: **Server tab → Admin console** (also in the Sessions header). One click opens the
console already signed in, in an app window (or the default browser if the window is blocked).
The launcher serves it at `/admin-console/` on its own loopback address and adds the admin token
itself when it forwards `/admin/api/*` to the server: the token never reaches the page, the URL
or the logs. It works for the local server and for a remote one chosen in Settings; for a remote
server with no known token the app asks for it once and keeps it on this computer.

## Config file

`eem-server.json` (keys optional; flags and `EEM_*` variables win): `port`, `bind`, `adminTokenFile`,
`dataDir`, `maxSessions`, `maxClients`, `sessionPasswords` (`required`), `logLevel`, `retentionDays`.

## Docker

```
cp docker/.env.example docker/.env        # Windows: copy docker\.env.example docker\.env
# edit docker/.env: EEM_ADMIN_TOKEN=<openssl rand -hex 24>   (docker compose reads it by itself)
docker compose -f docker/docker-compose.yml up -d --build
curl http://127.0.0.1:8090/v1/health
docker compose -f docker/docker-compose.yml down
```

Session data lives in the `eem-data` volume. The container refuses to start without a token.

## Giving testers the address

- LAN: `http://<local IP>:8090`. On Windows the first start makes Windows show its "Allow access" dialog for the
  program that runs the server (click Allow access; EEM adds no rule itself, see `docs/TROUBLESHOOTING.md` if no dialog
  appears). Linux: `sudo ufw allow 8090/tcp`.
- Docker: the host's address and `EEM_PORT`.
- Internet without port forwarding: in the launcher, Settings > Network > *Internet tunnel (cloudflared)*: **Download
  cloudflared** (official release, SHA-256 checked, only on click), then **Start tunnel**. The launcher shows the
  `wss://xxxx.trycloudflare.com` address with a Copy button: send it to your friends (it changes at every start).
  A tunnel makes outbound connections only, so Windows asks for no firewall permission. By hand it is
  `cloudflared tunnel --url http://localhost:8090`. Anyone with the address and the session password can join: keep
  sessions password-protected (`"sessionPasswords": "required"`); the launcher warns when the server does not require one.

Testers put the address in the launcher's "Saved servers" and the session password when joining.
