# EEM dedicated server in a container. The ONE Dockerfile: deploy/docker-compose.yml builds it from the
# sources, and tools/release_all.cjs copies it to docker/Dockerfile in the release folder, where it takes the
# prebuilt static binary instead. Nothing else to keep in sync.
#
# The build context is always a root folder, never this one:
#   from the repository   docker build -f server-rs/packaging/Dockerfile -t eem-server .
#   from a release folder docker build -f docker/Dockerfile --build-arg EEM_BIN=prebuilt -t eem-server .
#
# The image is scratch plus one static binary: no shell, no package manager, no libc, nothing to patch but
# EEM itself. It runs as uid 10001, keeps everything in the /data volume and checks its own health with
# `eem-server health` (the command line built into the server: exit 0 up, 3 down).
#
# The container listens on 0.0.0.0, so an admin token is mandatory (EEM_ADMIN_TOKEN); without one the server
# refuses to start. To keep it on this machine only, publish it on loopback: -p 127.0.0.1:8090:8090.
#
# Base images are pinned by digest; the tag next to each says what it is. To move to a newer one:
#   docker buildx imagetools inspect rust:1.96-alpine   (the "Digest:" line)

# source (default): build the server from server-rs/ (standard library only, nothing fetched by cargo).
ARG EEM_BIN=source

FROM rust:1.96-alpine@sha256:a41f7740f8b45d45795624eec13a8b42263cc700f19f7e4e86e04d3dda08a479 AS bin-source
WORKDIR /src
COPY server-rs/Cargo.toml server-rs/Cargo.lock ./
COPY server-rs/src ./src
RUN cargo build --release --locked --bin eem-server \
 && mkdir -p /out && cp target/release/eem-server /out/eem-server

# prebuilt: the static linux/eem-server of a release folder (tools/build_rust.cjs made it).
FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f AS bin-prebuilt
COPY linux/eem-server /out/eem-server

# The root file system of the final image, made where a shell exists: scratch has none to mkdir with.
FROM bin-${EEM_BIN} AS rootfs
RUN mkdir -p /rootfs/data /rootfs/tmp \
 && chmod 1777 /rootfs/tmp \
 && chown 10001:10001 /rootfs/data \
 && cp /out/eem-server /rootfs/eem-server \
 && chmod 755 /rootfs/eem-server

FROM scratch
COPY --from=rootfs /rootfs/ /
USER 10001:10001
# EEM_HOME: where an admin.token file would go; EEM_SERVER: where `eem-server health` looks.
ENV EEM_DATA=/data \
    EEM_HOME=/data \
    EEM_PORT=8090 \
    EEM_SERVER=http://127.0.0.1:8090
VOLUME /data
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["/eem-server", "health"]
ENTRYPOINT ["/eem-server", "--dedicated", "--bind", "0.0.0.0"]
