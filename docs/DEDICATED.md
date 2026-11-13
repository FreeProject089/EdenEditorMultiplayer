# Dedicated server

> A server for everyone behind a TLS proxy (public mode, `PORT`, Dockerfile in `server/`, launcher "Shared EEM server" setting): see `docs/HOSTING.md`.

Run the EEM server on a machine that stays up (a spare PC or a Linux VPS) so players join it from
anywhere with the launcher's "Saved servers" list. The server has no npm dependency: it needs Node
22.18 or newer, nothing else.

Status: the configuration, `/v1/info`, refusal rules and persistence across a restart are covered by
`tests/dedicated.test.ts`. The Docker image was built and run on a free port, reported `healthy`,
and answered `/v1/health` (2026-10-06). The systemd unit was checked by reading only.

**Fastest way, with Docker:** `tools\docker_up.bat` (Windows) or `tools/docker_up.sh` (Linux)
creates `deploy/.env` with a random admin token if missing, then runs
`docker compose -f deploy/docker-compose.yml up -d --build`. If you already have `deploy/.env`,
the one-liner is `docker compose -f deploy/docker-compose.yml up -d`.

## 1. The configuration file

Copy `server/eem-server.example.json` to `eem-server.json`. Every key is optional.

| Key | Default | Meaning |
|---|---|---|
| `port` | 8090 | TCP port (ws + http share it) |
| `bind` | `127.0.0.1` | address to listen on; `0.0.0.0` for the network |
| `adminToken` / `adminTokenFile` | none | admin token (12+ characters); the file form is read relative to the config file and trimmed |
| `dataDir` | per-user dir | sessions, snapshots, logs; relative to the config file |
| `maxSessions` | server default | cap on sessions |
| `maxClients` | server default | cap on simultaneous connections |
| `sessionPasswords` | `optional` | `required` refuses `session.create` without a password |
| `logLevel` | `info` | `debug`, `info`, `warn`, `error` |
| `retentionDays` | 0 (keep) | session files untouched for this many days are deleted at start and daily |

Precedence, highest first: CLI flag, `EEM_*` variable, config file, default. Flags: `--config`,
`--port`, `--bind`, `--data`, `--admin-token`, `--require-password`, `--max-clients`,
`--max-sessions`, `--retention-days`. Variables: `EEM_CONFIG`, `EEM_PORT`, `EEM_DATA`,
`EEM_ADMIN_TOKEN`, `EEM_LOG_LEVEL`, `EEM_MAX_CLIENTS`, `EEM_MAX_SESSIONS`, `EEM_RETENTION_DAYS`.
Unknown keys are reported as a warning at start (keys beginning with `_` are comments).

**The server refuses to start (exit code 2, one clear line) when it would listen on a non-loopback
address without an admin token**, whenever a config file or `--dedicated` is used. Without either,
`--host` and `--bind` keep the older convenience behaviour: a token is generated and printed.

Make a token: `openssl rand -hex 24` (Linux) or
`node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` (anywhere).

## 2. Windows PC

0. From a release zip (`docs/RELEASE.md`), just run `Start EEM Server.bat`: it creates
   `eem-server.json` and `admin.token` on first start, then runs the server.
1. Install Node 22.18+ and copy the repository (or just the `server` and `tools` folders).
2. Copy `server\eem-server.example.json` to `tools\eem-server.json`; set `adminToken` (or put it in
   `tools\admin.token` and use `adminTokenFile`).
3. Run `tools\server_start.bat`. It restarts the server after a crash, and does not loop on a
   refusal (exit 2) or a clean stop.
4. Open the port. The first time the server listens for other PCs, Windows shows its own "Allow access" dialog
   (the program named is the `node.exe` or `eem-server.exe` that runs it): click Allow access. If it never appears,
   see `docs/TROUBLESHOOTING.md` ("Windows ne demande pas l'acces"). A server run as a service has no desktop to show the
   dialog: create the rule once in Windows Defender Firewall with Advanced Security (Inbound Rules > New Rule > Port > TCP 8090).
5. Behind a home router, forward TCP 8090 to this PC.

## 3. Linux VPS with Docker

```bash
git clone <your copy of the repository> eem && cd eem
cp deploy/.env.example deploy/.env      # or run tools/docker_up.sh, which also makes the token
# edit deploy/.env: EEM_ADMIN_TOKEN (required), EEM_PORT, EEM_LOG_LEVEL, EEM_RETENTION_DAYS
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml logs -f
curl http://127.0.0.1:8090/v1/info
```

The image runs as the non-root `node` user, keeps its data in the `eem-data` volume (`/data`), and
has a HEALTHCHECK on `/v1/info`. Back up the volume: it is the whole state.

Without Docker, use `deploy/eem-server.service` (instructions in its header): config in
`/etc/eem/eem-server.json` with mode 600, data under `/var/lib/eem`, `systemctl enable --now eem-server`.

## 4. Ports and firewall

One TCP port (default 8090) carries WebSocket and HTTP. Open it inbound only: `ufw allow 8090/tcp`
on Ubuntu, a security-group rule at the cloud provider, a port forward at a home router. On Windows, EEM adds no rule itself: accept the "Allow access" dialog (section 2, step 4). To avoid opening a port, the app's cloudflared tunnel (Settings > Network, since 0.4.5) or your own `cloudflared tunnel` gives a `wss://` address instead.
`/health`, `/v1/health` and `/v1/info` are public by design and carry no secret: `/v1/info` returns
`serverVersion`, `uptimeSec`, `sessions` (count), `mode`, `auth`, and the configured caps.

## 5. Admin token

The token protects `/admin` and the admin API (header `x-eem-admin`). Keep it out of the command
line (it shows in process lists): use `adminTokenFile` or `EEM_ADMIN_TOKEN`. Rotate it by editing
the file and restarting. Sessions keep their own passwords; set `sessionPasswords: "required"` on a
public server.

## 6. TLS (wss://)

The server speaks plain HTTP/WS. Passwords travel in clear on plain `ws://`, so on the Internet put a
reverse proxy in front that terminates TLS and forwards WebSocket upgrades, then bind the server to
loopback (`"bind": "127.0.0.1"`). Set an admin token anyway: with no token the admin routes are granted only to a request that
is really local (loopback socket and Host header, no proxy header such as `X-Forwarded-For`), so through a proxy or a tunnel they are refused
(since 0.4.5; before it, every request arriving through a proxy came from 127.0.0.1 and was treated as the operator). Caddy, for example:

```
eem.example.org {
    reverse_proxy 127.0.0.1:8090
}
```

Caddy upgrades WebSocket automatically. With nginx, send `Upgrade` and `Connection` headers and a
long `proxy_read_timeout`. Players then use `wss://eem.example.org`.

## 7. Using it from the launcher

Setup > Network > Saved servers: add a name and the `ws://` or `wss://` address, "Refresh" shows
latency, version and session count of each, "Use" makes it the server for Play / Host / Join.
Details: `docs/LAUNCHER.md`.

## 8. Shutdown, restart, data

SIGINT and SIGTERM stop the server cleanly (exit 0, the log says so). Every accepted operation is
appended to the session log before it is acknowledged, and snapshots are written atomically, so a
crash or a kill loses nothing that was acknowledged; the test restarts a real process and checks the
entity is back. On Windows a child cannot receive SIGTERM, which is why the test kills hard there.

## 9. Not verified

- Docker build, compose, the HEALTHCHECK and the systemd unit (not run).
- Behaviour behind a TLS reverse proxy with real Arma clients.
- A launcher probe against a server across the Internet (latency numbers are from loopback).
