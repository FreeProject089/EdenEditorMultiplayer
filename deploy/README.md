# deploy

Files to run the EEM server as a dedicated service. Full walkthrough: `docs/DEDICATED.md`.

- `Dockerfile` : node:22-alpine, non-root, `/data` volume, HEALTHCHECK on `/v1/info`.
- `docker-compose.yml` : one service, restart policy, token from `deploy/.env`.
- `eem-server.service` : systemd unit (config from `/etc/eem/eem-server.json`).

None of these were executed by the author of this change (no Docker, no systemd on the
build machine): they were checked statically only.
