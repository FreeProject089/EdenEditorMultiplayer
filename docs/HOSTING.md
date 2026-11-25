# Hosting a shared EEM server

One EEM server, run once on a public host, that every player joins directly. Nobody opens a tunnel
or a router port to host a session any more: you paste one `wss://` address in the launcher.

**What it is.** The same `server/` that runs on your PC (zero npm dependency, Node 22.18+), started
in *public mode* (`--public` or `EEM_PUBLIC=1`) behind a reverse proxy that serves TLS. There is no
separate "cloud edition": `docs/DEDICATED.md` describes the same server and its options.

**What it is not.** The EEM web site is static (Netlify). A static host cannot hold WebSocket
connections or the long-lived session state, so the site itself cannot be the server. You need a
process that stays up: a small VPS, Fly.io, Render, Railway, or a spare PC at home. Which host to use
is your decision; nothing here creates an account for you.

## Requirements

- A machine or container platform that runs a long-lived process (a 1 vCPU / 512 MB VPS is enough
  for small groups; see `docs/CAPACITY.md`).
- Node 22.18 or newer, or Docker.
- A domain name and a TLS certificate, normally issued automatically by the proxy (Caddy does it).
- A persistent disk for `EEM_DATA` (sessions, snapshots, logs). Without it, a restart loses the sessions.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `EEM_PUBLIC` | off | `1` turns public mode on (same as `--public`). Binds `0.0.0.0` unless you give a bind. |
| `EEM_ADMIN_TOKEN` | none | **Required in public mode.** 12+ characters, for example `openssl rand -hex 24`. |
| `EEM_PORT` | - | Listen port. Wins over `PORT`. |
| `PORT` | - | The port Fly.io, Render, Railway and Heroku inject. Used when `EEM_PORT` is not set; default is 8090. |
| `EEM_DATA` | per-user dir | Where sessions, snapshots and logs live. Put it on a volume. |
| `EEM_TRUST_PROXY` | off | `1` when ONLY your reverse proxy can reach the port: the client address from the last `X-Forwarded-For` entry (or the one header named by `EEM_PROXY_HEADER`) is then used for per-client limits. Without it, behind a proxy every player shares one limiter bucket. Never set it if the port is directly reachable (a client could then pick its own address). It never makes a request count as local. |
| `EEM_PROXY_HEADER` | `X-Forwarded-For` | the one header your proxy sets to the client address (`X-Real-IP` with the nginx recipe below). No other header is read: a proxy passes the others through as the client wrote them. |
| `EEM_MAX_CONN`, `EEM_MAX_CONN_IP`, `EEM_MAX_SESSIONS`, `EEM_MAX_PLAYERS` | 2048 / 512 / 1000 / 128 | Caps. |
| `EEM_RETENTION_DAYS` | 0 (keep) | Delete sessions idle for this many days. |
| `EEM_LOG_LEVEL`, `EEM_LOG_JSON` | `info`, off | Logging. |

**Public mode refuses to start without an admin token** (exit code 2, one line on stderr). No
default or random token is generated on purpose: a public server whose token you never saw is a
server you cannot operate. It also requires the token on a loopback bind, because a reverse proxy
on the same machine reaches the server over loopback, and a loopback bind is exactly where "no token,
open to the operator" used to apply. In public mode no per-user `admin.token` file is created either.

## Docker

The image is built from `server/` only (`server/Dockerfile`, node:22-alpine, non-root, data in `/data`):

```bash
docker build -t eem-server server
docker run -d --name eem --restart unless-stopped \
  -p 127.0.0.1:8090:8090 -v eem-data:/data \
  -e EEM_ADMIN_TOKEN="$(openssl rand -hex 24)" -e EEM_TRUST_PROXY=1 \
  eem-server
docker logs eem        # look for: listening on 0.0.0.0:8090 mode=dedicated, public mode
curl http://127.0.0.1:8090/v1/info
```

Keep the token somewhere you can read it again (a password manager); the container does not print
it. Binding the published port to `127.0.0.1` (above) means only the proxy on the same host can reach it.

On a platform that injects `PORT` (Fly.io, Render, Railway), set `EEM_ADMIN_TOKEN` as a secret, attach
a volume at `/data`, and do not set `EEM_PORT`. The platform's edge already terminates TLS.

Without Docker: `EEM_PUBLIC=1 EEM_ADMIN_TOKEN=... EEM_DATA=/var/lib/eem node server/src/index.ts`
(`deploy/eem-server.service` is a systemd unit for it).

## TLS: wss:// on 443 with Caddy

Caddy gets and renews the certificate and forwards the WebSocket upgrade with no extra setting.
`Caddyfile`:

```
eem.example.org {
    reverse_proxy 127.0.0.1:8090
}
```

Point the DNS record of `eem.example.org` at the host and open TCP 80 and 443. Players then use
`wss://eem.example.org`. Check it: `curl https://eem.example.org/v1/info`.

nginx works too, but it needs the upgrade headers and the real Host (with `EEM_TRUST_PROXY=1`, also set `EEM_PROXY_HEADER=X-Real-IP`):

```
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

`/v1/info` is public and carries no secret (version, uptime, number of sessions, `auth`).

## How players join

1. Open the EEM launcher: Settings > Network > "Shared EEM server", paste `wss://eem.example.org`,
   Save. (Only `ws://` and `wss://` addresses are accepted, without a login in the address.)
2. On the Join page, "Use the shared EEM server" is now offered first. One click selects it; the
   launcher then probes the server and says whether it answered, with the delay. It never says
   "connected" before the server itself replied.
3. The session list, Host and Join all use that server. Without an address in settings, nothing
   changes: the launcher keeps using this PC or the tunnel.

A player can also add the same address as a normal saved server ("Change server" on the Play page).

## Security notes

- **Admin token.** It opens the admin console and the admin HTTP API. Anyone with it can read and
  close every session. Keep it to the operator; players never need it. Rotate it by restarting with a
  new `EEM_ADMIN_TOKEN`.
- **"Really local" never applies behind a proxy.** The server treats a request as the operator's own
  only when the socket is loopback, the `Host` names loopback and no proxy header is present, and only
  when no admin token is set. In public mode a token is always set, so this path is closed. If you run
  the server without public mode behind nginx with its default `Host` ($proxy_host = `127.0.0.1`) and
  no token, a proxied request can look local: use public mode, or set the token.
- **Public vs private sessions.** A public session is listed for everyone and does not allow init
  scripts by default; a private session is reachable only with its join code. Give sessions a
  password (the host sets it; `sessionPasswords: required` in a config file forces it, see
  `docs/DEDICATED.md`). Anyone who can reach the server can create sessions: cap them with
  `EEM_MAX_SESSIONS` and `EEM_MAX_CONN_IP`.
- **`allowInit`.** Init scripts, and code attached to objects or the mission, only run on clients
  when the session setting `allowInit` is on. It defaults on for private sessions and off for public
  ones. On a shared server keep it off unless you trust everyone in that session: a member who can
  send init code is running code on every other member's Arma.
- **TLS.** Use `wss://`. Session passwords and the join codes travel in clear over `ws://`.
- **Updates.** The server and the addon must share the protocol major version (`docs/COMPAT.md`).
  Pull and rebuild the image when you publish a new release.
- **Backups.** `EEM_DATA` is the whole state.

## Limits, honestly

- Netlify (the site's host) cannot run this. The shared server must run somewhere else.
- One process, one disk: no clustering. Capacity figures are in `docs/CAPACITY.md`.
- Free tiers that sleep when idle will drop live sessions and cold-start slowly; use an always-on plan
  for real sessions.
- Not yet measured with a real two-PC session on a public host: the protocol and the proxy
  behaviour are covered by tests (`tests/hosting.test.ts`), the live ghost between two Arma clients
  is still unverified (see `docs/TODO.md`). The Docker image and the Caddy recipe were written but
  not built or run in this change.
