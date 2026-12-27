# The compiler core: Rust to WASM, with the exact tools of flake.lock (as in development).
FROM nixos/nix:2.36.1 AS core
WORKDIR /app
COPY flake.nix flake.lock ./
RUN nix --extra-experimental-features "nix-command flakes" develop path:/app -c true
COPY scripts scripts
COPY core core
RUN nix --extra-experimental-features "nix-command flakes" develop path:/app -c bash scripts/build-core.sh

# Everything (incl. server deps) is bundled into build/, so the runtime image needs no node_modules.
FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
COPY --from=core /app/core/pkg core/pkg
RUN DATA_DIR=/tmp/data bun run build

FROM oven/bun:1.4.5-slim
WORKDIR /app
# what the server uses for repositories
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client \
  && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
COPY --from=build /app/build ./build
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 3000
# without the proxy's secret everybody gets 401: then the server is up and careful
HEALTHCHECK --interval=1m CMD bun -e "fetch('http://localhost:3000/').then(r=>process.exit(r.status===401?0:1),()=>process.exit(1))"
CMD ["bun", "build/index.js"]
