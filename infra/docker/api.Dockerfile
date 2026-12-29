# syntax=docker/dockerfile:1.7
# NEIKart API + pg-boss worker (one image, two commands).
#   docker build -f infra/docker/api.Dockerfile -t neikart-api .
#   API:      docker run ... neikart-api                      (node dist/server.js, port 4000, GET /up)
#   Worker:   docker run ... neikart-api node dist/worker.js
#   Migrate:  docker run ... neikart-api node dist/migrate.js
# Build context: repo root (see /.dockerignore). No secrets are read at build time.

ARG NODE_VERSION=26
ARG PNPM_VERSION=12.29.0
ARG TURBO_VERSION=2.11.16

# ---------- base: Node + pinned pnpm (Node 25+ no longer ships corepack) ----------
FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN npm install -g --no-fund --no-audit pnpm@${PNPM_VERSION}
WORKDIR /repo

# ---------- prune: only @toumun/api and the workspace packages it uses ----------
FROM base AS prune
ARG TURBO_VERSION
RUN npm install -g --no-fund --no-audit turbo@${TURBO_VERSION}
COPY . .
RUN turbo prune @toumun/api --docker

# ---------- build: install from the pruned lockfile, bundle, deploy prod deps ----------
FROM base AS build
# simple-git-hooks (root devDep) is not in allowBuilds; its git-hook script is meaningless in an image, so a skipped
# build is a warning here rather than an error. allowBuilds itself is untouched.
# Manifests + lockfile + pnpm-workspace.yaml (supply-chain settings kept) first, for layer caching.
COPY --from=prune /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter "@toumun/api..."
COPY --from=prune /repo/out/full/ .
COPY infra/docker/bundle-api.mjs infra/docker/bundle-api.mjs
RUN cd apps/api && node ../../infra/docker/bundle-api.mjs
# Production node_modules only, flat (hoisted) so the bundle can import deps of bundled workspace packages (pg, ...).
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @toumun/api deploy --prod --legacy --config.node-linker=hoisted /out && \
    cd /out && rm -rf src test scripts categories demo eslint.config.js vitest.config.ts tsconfig.json && cd /repo && \
    cp -r apps/api/dist /out/dist && \
    cp -r packages/db/migrations /out/migrations

# ---------- runtime ----------
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production PORT=4000 \
    MEDIA_DIR=/data/media KYC_DIR=/data/kyc \
    NODE_OPTIONS=--enable-source-maps
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# Local-disk storage (STORAGE_DRIVER=local) lives on a volume; production uses S3/R2.
# The app never runs npm/npx/corepack; removing them drops their bundled packages (e.g. a vulnerable tar) from the image.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
RUN mkdir -p /data/media /data/kyc && chown -R node:node /data
VOLUME ["/data"]
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/up').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
