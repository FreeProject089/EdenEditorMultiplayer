#!/bin/sh
# Start the EEM server in Docker. Creates deploy/.env with a random admin token if it
# is missing (never overwritten, never committed), then runs compose.
set -e
cd "$(dirname "$0")/.."
node tools/docker_env.cjs
docker compose -f deploy/docker-compose.yml up -d --build
PORT=$(sed -n 's/^EEM_PORT=//p' deploy/.env | head -1)
echo "[EEM] started. Check: curl http://127.0.0.1:${PORT:-8090}/v1/health"
