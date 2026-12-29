# syntax=docker/dockerfile:1.7
# NEIKart Next.js sites (standalone output). One file for all three apps:
#   docker build -f infra/docker/next.Dockerfile --build-arg APP=web        --build-arg PORT=3000 -t neikart-web .
#   docker build -f infra/docker/next.Dockerfile --build-arg APP=seller-web --build-arg PORT=3001 -t neikart-seller-web .
#   docker build -f infra/docker/next.Dockerfile --build-arg APP=admin-web  --build-arg PORT=3002 -t neikart-admin-web .
# NEXT_PUBLIC_* values are inlined into the browser bundle at build time, so they are build args (public values only).
# Server-only settings (API_URL, SENTRY_DSN, IOS_BUNDLE_ID, ...) are read at run time from the container env.

ARG NODE_VERSION=26
ARG PNPM_VERSION=12.29.0
ARG TURBO_VERSION=2.11.16

# ---------- base: Node + pinned pnpm (Node 25+ no longer ships corepack) ----------
FROM node:${NODE_VERSION}-slim AS base
ARG PNPM_VERSION
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install -g --no-fund --no-audit pnpm@${PNPM_VERSION}
WORKDIR /repo

# ---------- prune: only this app and the workspace packages it uses ----------
FROM base AS prune
ARG APP=web
ARG TURBO_VERSION
RUN npm install -g --no-fund --no-audit turbo@${TURBO_VERSION}
COPY . .
RUN turbo prune @toumun/${APP} --docker

# ---------- build ----------
FROM base AS build
ARG APP=web
# simple-git-hooks (root devDep) is not in allowBuilds; its git-hook script is meaningless in an image, so a skipped
# build is a warning here rather than an error. allowBuilds itself is untouched.
COPY --from=prune /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile --filter "@toumun/${APP}..."
COPY --from=prune /repo/out/full/ .
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_MEDIA_URL
ARG NEXT_PUBLIC_SELLER_URL
ARG NEXT_PUBLIC_ADMIN_URL
# admin-web only: the hidden path the panel is served under (next.config.ts basePath).
ARG ADMIN_BASE_PATH=/adminowner
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ENV NODE_ENV=production \
    NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} \
    NEXT_PUBLIC_MEDIA_URL=${NEXT_PUBLIC_MEDIA_URL} \
    NEXT_PUBLIC_SELLER_URL=${NEXT_PUBLIC_SELLER_URL} \
    NEXT_PUBLIC_ADMIN_URL=${NEXT_PUBLIC_ADMIN_URL} \
    ADMIN_BASE_PATH=${ADMIN_BASE_PATH} \
    NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN} \
    NEXT_PUBLIC_SUPPORT_EMAIL=${NEXT_PUBLIC_SUPPORT_EMAIL}
RUN pnpm --filter "@toumun/${APP}" build && \
    mkdir -p /out && \
    cp -r apps/${APP}/.next/standalone/. /out/ && \
    mkdir -p /out/apps/${APP}/.next && \
    cp -r apps/${APP}/.next/static /out/apps/${APP}/.next/static && \
    if [ -d apps/${APP}/public ]; then mkdir -p /out/apps/${APP}/public && cp -r apps/${APP}/public/. /out/apps/${APP}/public/; fi

# ---------- runtime ----------
FROM node:${NODE_VERSION}-slim AS runtime
ARG APP=web
ARG PORT=3000
ARG ADMIN_BASE_PATH=/adminowner
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=${PORT} APP=${APP} ADMIN_BASE_PATH=${ADMIN_BASE_PATH}
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# The app never runs npm/npx/corepack; removing them drops their bundled packages (e.g. a vulnerable tar) from the image.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
USER node
EXPOSE ${PORT}
# /icon.png is a static file every app serves without auth or an API call.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+(process.env.ADMIN_BASE_PATH&&process.env.APP==='admin-web'?process.env.ADMIN_BASE_PATH:'')+'/icon.png').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "exec node apps/${APP}/server.js"]
