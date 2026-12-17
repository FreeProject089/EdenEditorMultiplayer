# deploy

Files to run the EEM server as a dedicated service. Full walkthrough: `docs/user/hosting.md`.

- `docker-compose.yml` : one service built from `server-rs/packaging/Dockerfile` (the only Dockerfile: scratch plus
  the static Rust server, uid 10001, `/data` volume, HEALTHCHECK `eem-server health`), restart policy, settings from `deploy/.env` (copy `.env.example`; git-ignored).
- `linux/eem-server.service` : the systemd unit of the Linux tar.gz layout. A server built from source uses
  `server-rs/packaging/eem-server.service` instead (same unit, binary in `/usr/local/bin`).

The image was built from a prebuilt static binary and run on 2026-12-10 (healthy, `/v1/health` ok, refuses to
start without a token). The systemd units were checked statically only. Helpers: `tools/docker_up.bat`, `tools/docker_up.sh`.
