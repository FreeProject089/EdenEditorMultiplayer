# Running the server

## Ports

| Port | Who | Notes |
|---|---|---|
| TCP 8090 | EEM server (HTTP `/v1/*` and WebSocket share it) | open it for players; change with `--port`, `EEM_PORT` or `"port"` in `eem-server.json` |
| TCP 8181 | the launcher's page | local to the player's PC; never expose it |

## Admin token (EEM_ADMIN_TOKEN)

Required when the server listens beyond localhost. 12+ characters; it lets you create sessions and use
the admin API. Testers never need it.

| Where | How |
|---|---|
| Windows cmd | `set EEM_ADMIN_TOKEN=a-long-random-token` then `windows\eem-server.exe --host` |
| Windows PowerShell | `$env:EEM_ADMIN_TOKEN="a-long-random-token"; .\windows\eem-server.exe --host` |
| Linux, foreground | `EEM_ADMIN_TOKEN=$(openssl rand -hex 24) linux/start.sh` |
| Linux, installed | the file `admin.token` in the config folder (created for you, mode 600) |
| Docker | `EEM_ADMIN_TOKEN=` in `docker/.env` |

`--host` on Windows generates a token and prints it in the window when you set none.

## Config file

`eem-server.json` (keys optional; flags and `EEM_*` variables win): `port`, `bind`, `adminTokenFile`,
`dataDir`, `maxSessions`, `maxClients`, `sessionPasswords` (`required`), `logLevel`, `retentionDays`.

## Docker

```
cp docker/.env.example docker/.env        # Windows: copy docker\.env.example docker\.env
# edit docker/.env: EEM_ADMIN_TOKEN=<openssl rand -hex 24>
docker compose -f docker/docker-compose.yml up -d --build
curl http://127.0.0.1:8090/v1/health
docker compose -f docker/docker-compose.yml down
```

Session data lives in the `eem-data` volume. The container refuses to start without a token.

## Giving testers the address

- LAN: `http://<local IP>:8090`; open the port in the firewall (Windows: allow `eem-server.exe`;
  Linux: `sudo ufw allow 8090/tcp`).
- Docker: the host's address and `EEM_PORT`.
- Internet without port forwarding: `cloudflared tunnel --url http://localhost:8090`, then hand out
  the `https://....trycloudflare.com` address it prints. Anyone with the address and the session
  password can join: keep sessions password-protected (`"sessionPasswords": "required"`).

Testers put the address in the launcher's "Saved servers" and the session password when joining.
