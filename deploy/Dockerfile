# EEM dedicated server. Zero npm dependencies: the image only needs node.
#   docker build -f deploy/Dockerfile -t eem-server .
#   or, simply:  docker compose -f deploy/docker-compose.yml up -d --build
FROM node:22-alpine
ENV NODE_ENV=production \
    EEM_DATA=/data \
    EEM_PORT=8090
WORKDIR /app
COPY server/src ./server/src
COPY server/package.json ./server/package.json
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME /data
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${EEM_PORT}/v1/health" >/dev/null || exit 1
# The container binds 0.0.0.0, so an admin token is mandatory: pass EEM_ADMIN_TOKEN
# (deploy/.env, see deploy/.env.example). Without it the server refuses to start.
CMD ["node", "server/src/index.ts", "--dedicated", "--bind", "0.0.0.0"]
