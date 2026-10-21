# EEM dedicated server in a container. Zero npm dependencies: the image only needs node.
# Build context is the root of this release folder (see docker-compose.yml):
#   docker compose -f docker/docker-compose.yml up -d --build
FROM node:22-alpine
ENV NODE_ENV=production \
    EEM_DATA=/data \
    EEM_PORT=8090
WORKDIR /app
COPY linux/server-js/eem-server.js ./eem-server.js
RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME /data
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${EEM_PORT}/v1/health" >/dev/null || exit 1
# The container binds 0.0.0.0, so an admin token is mandatory: EEM_ADMIN_TOKEN (docker/.env).
CMD ["node", "eem-server.js", "--dedicated", "--bind", "0.0.0.0"]
