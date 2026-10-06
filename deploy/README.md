# deploy

Files to run the EEM server as a dedicated service. Full walkthrough: `docs/DEDICATED.md`.

- `Dockerfile` : node:22-alpine, non-root, `/data` volume, HEALTHCHECK on `/v1/health`.
- `docker-compose.yml` : one service, restart policy, settings from `deploy/.env` (copy `.env.example`; git-ignored).
- `eem-server.service` : systemd unit (config from `/etc/eem/eem-server.json`).

The Docker image and compose file were built and run (healthy, `/v1/health` ok). The systemd
unit was checked statically only. Helpers: `tools/docker_up.bat`, `tools/docker_up.sh`.
