# EEM shared public server: the existing server/ and nothing else. Zero npm dependencies.
# Build CONTEXT is this folder (server/), so only server/ is copied:
#   docker build -t eem-server server
#   docker run -d --name eem --restart unless-stopped -p 8090:8090 -v eem-data:/data \
#     -e EEM_ADMIN_TOKEN="$(openssl rand -hex 24)" eem-server
# Put a TLS proxy in front (Caddy, nginx, the platform's edge) to get wss://. See docs/HOSTING.md.
# (deploy/Dockerfile is the variant built from the repository root, with docker compose.)
FROM node:22-alpine
ENV NODE_ENV=production \
    EEM_DATA=/data \
    EEM_PORT=8090
WORKDIR /app
COPY src ./src
COPY package.json ./package.json
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME /data
EXPOSE 8090
# Port: EEM_PORT, else the PORT a platform injects, else 8090 (no EEM_PORT is baked in, so PORT can win).
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${EEM_PORT:-${PORT:-8090}}/v1/health" >/dev/null || exit 1
# --public: binds 0.0.0.0 and REFUSES to start without EEM_ADMIN_TOKEN (12+ characters).
CMD ["node", "src/index.ts", "--public"]
