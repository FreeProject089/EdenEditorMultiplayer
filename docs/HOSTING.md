# Hosting

Every EEM session runs on an EEM server. The server keeps the mission, decides the order of changes and sends
them to everyone. This page explains where that server can run and how players reach it.

## Choose a setup

| Setup | Who it suits | What to do |
|---|---|---|
| This PC | You host, friends join for an evening | Eden > EEM panel > **Host session**. Nothing to install. |
| Same network | A LAN, or friends on one VPN | Same as above. The invite holds your local address. |
| Internet from this PC | Friends elsewhere, no server of your own | A tunnel from the EEM app, a router port forward, or a VPN. |
| Shared or dedicated server | A unit or community that edits often | Run the server on an always-on PC or a VPS. Everybody joins it. |

## This PC

**Host session** in the Eden panel starts the EEM server bundled with the mod on this PC, on TCP port 8090,
listening on the local network. It stops when the game closes. The EEM app can also run a server on this PC:
**Settings** > **Network** > **Host from this PC** > **Start and use**.

The first time the EEM server runs, Windows may ask whether to allow it on the network. Click **Allow access**.
If the question was cancelled once, Windows does not ask again: open the Windows Firewall settings, choose
**Allow an app through firewall** and allow the EEM server on private networks. When the app runs the server,
**Settings** > **Network** shows the firewall state and has a button that opens those settings.

## Same network

Players on the same network join with the invite. The invite and **Copy address** give the address of this PC
on the local network, for example `ws://192.168.1.20:8090`.

A VPN that puts everybody on one virtual network (Tailscale, ZeroTier, Radmin VPN) works the same way: give the
host's VPN address.

## Internet from this PC

Pick one:

- **Tunnel (EEM app, Windows).** **Settings** > **Network** > **Internet tunnel (cloudflared)**. **Download cloudflared** fetches the official Cloudflare release and checks its SHA-256; nothing is downloaded before you click. **Start tunnel** shows a `wss://....trycloudflare.com` address: send it to your friends. The address changes every time the tunnel starts. A tunnel only connects outward, so no firewall or router change is needed.
- **Port forward.** Forward TCP 8090 on your router to this PC, then give `ws://<your public address>:8090`.
- **VPN.** See [Same network](#same-network).

Anyone who has the address can try to join. Give every session a password. The app warns when the server does
not require one.

## Shared or dedicated server

The shared server is the same EEM server, run on a machine that stays on. It needs Node.js 22.18 or newer, or
Docker, and nothing else. One TCP port carries both WebSocket and HTTP.

For players on the internet, run it in public mode behind a reverse proxy that serves TLS, and give players a
`wss://` address. A free tier that sleeps when idle drops live sessions: use an always-on plan.

### Windows

- From the release folder: run `Start EEM Server.bat`. The first start creates `eem-server.json` and `admin.token`, and prints where the token file is.
- From a copy of the repository: copy `server\eem-server.example.json` to `tools\eem-server.json`, set the admin token, then run `tools\server_start.bat`. It restarts the server after a crash and stops on a refused configuration or a clean stop.

A server run as a Windows service has no desktop to show the firewall question. Create the rule once in Windows
Defender Firewall with Advanced Security: Inbound Rules > New Rule > Port > TCP 8090.

### Linux with Docker

```bash
cp deploy/.env.example deploy/.env          # set EEM_ADMIN_TOKEN, or run tools/docker_up.sh
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml logs -f
curl http://127.0.0.1:8090/v1/info
```

`tools/docker_up.sh` (Linux) and `tools\docker_up.bat` (Windows) create `deploy/.env` with a random admin token
when it is missing, then start the container. The image runs as a non-root user, keeps its data in the
`eem-data` volume (`/data`) and has a health check on `/v1/health`.

A single image built from `server/` only:

```bash
docker build -t eem-server server
docker run -d --name eem --restart unless-stopped \
  -p 127.0.0.1:8090:8090 -v eem-data:/data \
  -e EEM_PUBLIC=1 -e EEM_ADMIN_TOKEN="$(openssl rand -hex 24)" -e EEM_TRUST_PROXY=1 \
  eem-server
```

Keep the token in a password manager: the container does not print it.

### Linux without Docker

`deploy/eem-server.service` is a systemd unit; its header lists the install steps. It reads the configuration
from `/etc/eem/eem-server.json` (mode 600) and may write only under `/var/lib/eem`, so set `dataDir` in the
configuration to a folder there, for example `/var/lib/eem/data`. Then run `systemctl enable --now eem-server`.
`deploy/linux/start.sh` starts the server from a release archive.

### Hosting platforms

On a platform that injects `PORT` (Fly.io, Render, Railway), set `EEM_PUBLIC=1` and `EEM_ADMIN_TOKEN` as secrets
and attach a volume at `/data`. The platform's edge terminates TLS. The Docker images set `EEM_PORT=8090`, which
wins over `PORT`: set the platform's internal port to 8090. Without Docker, leave `EEM_PORT` unset and the server
uses `PORT`.

### TLS with a reverse proxy

The server speaks plain HTTP and WebSocket. Passwords and join codes travel in clear over `ws://`, so on the
internet put a proxy in front that serves TLS, and bind the server to loopback.

Caddy gets and renews the certificate and forwards WebSocket by itself:

```text
eem.example.org {
    reverse_proxy 127.0.0.1:8090
}
```

Point the DNS record at the host and open TCP 80 and 443. Players then use `wss://eem.example.org`.
Check with `curl https://eem.example.org/v1/info`.

nginx needs the upgrade headers. With `EEM_TRUST_PROXY=1`, also set `EEM_PROXY_HEADER=X-Real-IP`:

```nginx
location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_read_timeout 3600s;
}
```

## How players connect to a server

- **In Eden:** EEM panel > **Setup** > **Server...**, enter the address (`ws://host:8090` or `wss://host`), then **Connect** in the Session tab. An invite line that names the server switches to it by itself.
- **In the EEM app:** **Settings** > **Network** > **Shared EEM server**, paste the address, **Save**. The join card of the **Sessions** page then offers **Use the shared EEM server**. On the **Play** page, **Change server** > **Add a server** saves other addresses.
- **From Arma's main menu:** the EEM screen lists the sessions of the configured server, with **Join selected**, **Join by code...** and **Host on terrain**.

Only `ws://` and `wss://` addresses are accepted, without a login or password in the address.

## Settings

Precedence, highest first: command-line flag, environment variable, configuration file, default.

### Configuration file

Copy `server/eem-server.example.json` to `eem-server.json`. Every key is optional. Unknown keys are reported at
start; keys that begin with `_` or `$` are comments.

| Key | Default | Meaning |
|---|---|---|
| `port` | 8090 | TCP port for WebSocket and HTTP |
| `bind` | `127.0.0.1` (`0.0.0.0` in public mode) | Address to listen on; `0.0.0.0` for the network |
| `adminToken` / `adminTokenFile` | none | Admin token, 12 characters or more. The file path is relative to the configuration file. |
| `dataDir` | per-user folder | Sessions, versions and logs. Relative to the configuration file. |
| `maxSessions` | 1000 | Session cap, 1 to 100000 |
| `maxClients` | 2048 | Connection cap, 1 to 100000 |
| `maxPlayersPerSession` | 128 | Members per session, 1 to 256 |
| `sessionPasswords` | `optional` | `required` refuses a session without a password |
| `logLevel` | `info` | `debug`, `info`, `warn`, `error` |
| `retentionDays` | 0 (keep) | Delete sessions idle for this many days, at start and daily |

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `EEM_PUBLIC` | off | `1` turns on public mode (same as `--public`): listens on `0.0.0.0` unless `bind` is set, and requires an admin token |
| `EEM_ADMIN_TOKEN` | none | Admin token |
| `EEM_PORT` | 8090 | Listen port. Wins over `PORT` |
| `PORT` | none | Port injected by hosting platforms, used when `EEM_PORT` is not set |
| `EEM_CONFIG` | none | Path of the configuration file (same as `--config`) |
| `EEM_DATA` | per-user folder | Data folder. Put it on a persistent volume |
| `EEM_HOME` | `%LOCALAPPDATA%\EEM` or `~/.config/eem` | The per-user EEM folder |
| `EEM_MAX_SESSIONS` | 1000 | Session cap |
| `EEM_MAX_CLIENTS` | 2048 | Connection cap |
| `EEM_MAX_PLAYERS` | 128 | Members per session, at most 256 |
| `EEM_MAX_CONN`, `EEM_MAX_CONN_IP` | 2048, 512 | Open connections in total and per address |
| `EEM_TRUST_PROXY` | off | `1` when only your reverse proxy can reach the port: per-client limits then use the address the proxy sends. Never set it when the port is reachable directly |
| `EEM_PROXY_HEADER` | `X-Forwarded-For` | The one header your proxy sets to the client address |
| `EEM_RETENTION_DAYS` | 0 (keep) | Delete sessions idle for this many days |
| `EEM_LOG_LEVEL`, `EEM_LOG_JSON` | `info`, off | Log level; `1` writes JSON log lines |

### Command-line flags

`--config FILE`, `--port N`, `--bind ADDR`, `--data DIR`, `--admin-token T`, `--public`, `--dedicated`,
`--require-password`, `--max-clients N`, `--max-sessions N`, `--max-players N`, `--retention-days N`.

`--dedicated` refuses to listen on a non-loopback address without an admin token.

Keep the token out of the command line on a shared machine: it shows in process lists. Use `adminTokenFile` or
`EEM_ADMIN_TOKEN`.

## Admin token

The admin token opens the admin console and the admin API (header `x-eem-admin`). With it, anyone can read and
close every session. Players never need it.

Where the server looks, first match wins:

1. `--admin-token`, then the `EEM_ADMIN_TOKEN` variable.
2. A `.env` file next to the server program, in the server folder, or in the EEM folder.
3. `admin.token` in the EEM folder (`%LOCALAPPDATA%\EEM\admin.token`, on Linux `~/.config/eem/admin.token`). Created on the first start when nothing else is set. Logs show only its first 4 characters.

With a configuration file (`--config`), `--dedicated` or public mode, the token is yours to provide and nothing is
generated. In those modes the server refuses to start (exit code 2, one line on stderr) when it would listen on a
non-loopback address, or run in public mode, without a token.

Make a token with `openssl rand -hex 24`, or
`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. Rotate it by changing it and
restarting the server.

Without a token, a server grants admin rights only to requests that are really local: loopback socket,
loopback `Host`, and no proxy header. A tunnel or proxy on the same PC never gets them.

## Admin console

- **EEM app:** **Server** page > **Admin console**. For the server of this PC, the app adds the admin token itself; the token never reaches the page or the address bar. For a remote server, the app asks for its token once and keeps it on this computer.
- **Browser:** `http://<server>/admin/`. With the admin token: all sessions, clients, the log, and actions (versions, close, kick). With a session's join code: read-only branches, activity and presence of that session, unless the session has a password.
- **In Eden:** **Setup** > **Web console** opens the EEM app's console when the app runs, otherwise the console of the server you are connected to.

## Ports

| Port | Used by | Open it? |
|---|---|---|
| TCP 8090 | EEM server (WebSocket and HTTP) | Yes, for players on other PCs. Change with `--port`, `EEM_PORT` or `port`. |
| TCP 8181 | The EEM app's own page | No. It stays local to the player's PC. |

`/health`, `/v1/health` and `/v1/info` are public and carry no secret. `/v1/info` returns the server version,
uptime, the number of sessions, the mode and the session and client caps.

## Capacity

The server runs on one thread: core speed matters more than core count. A 1 vCPU / 512 MB VPS is enough for small
groups. On a desktop CPU, one session of 128 editors stays around 16 ms broadcast delay at the 95th percentile, and
64 sessions of 6 people (384 users) around 13 ms. Memory is about 90 MB idle plus about 0.3 MB per user. The
default cap is 128 members per session, at most 256. Measurement details are in [Testing](TESTING.md#capacity).

## Security

- **Session passwords.** Give sessions a password on any server reachable from the internet. `"sessionPasswords": "required"` or `--require-password` makes them mandatory.
- **Public and private sessions.** A public session is listed for everyone on the server. A private session is reachable only with its join code.
- **Code in the mission.** Init fields, conditions, scripts and mission-folder scripts are synced only when code sync is on for the session. It is off by default for public sessions (including **Host session**) and on for private ones. The host switches it with `codesync on` or `codesync off` in the panel command line. Keep it off unless you trust everyone in the session: code sent by a member runs in every other member's game.
- **Creating sessions.** Anyone who can reach the server can create sessions. Cap them with `EEM_MAX_SESSIONS` and `EEM_MAX_CONN_IP`.
- **Versions.** The server and the mod must share the same protocol version. Update the server when you update the mod.

## Data, stop and restart

- `EEM_DATA` (or `dataDir`) is the whole state: sessions, versions, logs. Back it up.
- Accepted changes are appended to the session log as they arrive, and versions are written atomically (temporary file, then rename).
- SIGINT and SIGTERM stop the server cleanly.
