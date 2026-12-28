# Staging deploy with Kamal 2

Kamal deploys **one service (one image) per config file**, so NEIKart has four files, all run from the repo root:

| File                    | Service             | Image built from                          | Proxy host (placeholder)     | Health check |
| ----------------------- | ------------------- | ----------------------------------------- | ---------------------------- | ------------ |
| `deploy.yml`            | `neikart-api`       | `infra/docker/api.Dockerfile`             | `api.staging.example.com`    | `GET /up`    |
| `deploy.web.yml`        | `neikart-web`       | `infra/docker/next.Dockerfile` APP=web    | `staging.example.com`        | `/icon.png`  |
| `deploy.seller-web.yml` | `neikart-seller-web`| `infra/docker/next.Dockerfile` APP=seller-web | `seller.staging.example.com` | `/icon.png`  |
| `deploy.admin-web.yml`  | `neikart-admin-web` | `infra/docker/next.Dockerfile` APP=admin-web  | `admin.staging.example.com`  | `/icon.png`  |

`deploy.yml` (the API) also owns:

- the **worker** role: same image, `cmd: node dist/worker.js`, no proxy, image HEALTHCHECK disabled;
- the **postgres** (`postgis/postgis:18-3.6`) and **valkey** (`valkey/valkey:9-alpine`) accessories with named volumes,
  bound to `127.0.0.1` on the host only. Containers reach them over Kamal's docker network as
  `neikart-api-postgres:5432` and `neikart-api-valkey:6379`;
- the **pre-deploy hook** (`infra/kamal/hooks/pre-deploy`, via `hooks_path`) that runs `node dist/migrate.js` in a
  one-off container of the new version before any container is swapped.

All four configs pass `kamal config` (Kamal 2.13).

## Before the first deploy

1. Replace the placeholders: `203.0.113.10` (server IP), every `*.staging.example.com` host, the S3 bucket names and
   `MEDIA_PUBLIC_URL` in `deploy.yml`, and the `NEXT_PUBLIC_*` build args in the three web files. Point DNS at the server.
2. Registry: export `KAMAL_REGISTRY_SERVER` (default `ghcr.io`), `KAMAL_REGISTRY_NAMESPACE` (default `neikart`),
   `KAMAL_REGISTRY_USERNAME`, `KAMAL_REGISTRY_PASSWORD`.
3. Secrets: `mkdir -p .kamal && cp infra/kamal/secrets.example .kamal/secrets` and export the variables it reads
   (or switch lines to `kamal secrets fetch` with your password manager). `.kamal/secrets*` is git- and docker-ignored.
   Every key listed under `env.secret` must exist in that file (blank is fine for optional integrations — blank
   Cashfree keys mean the payment simulator, so set the **Cashfree sandbox** keys on staging).
4. Install Kamal 2 locally (`gem install kamal`, or the `ghcr.io/basecamp/kamal` image).

## Deploy

`builder.context: .` builds from the working tree (not a git archive). The repo has no commits yet, so Kamal can't
use a commit hash as the version — pass one explicitly (once there are commits you can drop `--version`):

```sh
V=$(date +%Y%m%d%H%M%S)
kamal setup  -c infra/kamal/deploy.yml --version "$V"        # first time: boots accessories, proxy, api, worker
kamal deploy -c infra/kamal/deploy.yml --version "$V"        # later deploys (migrations run first)
kamal deploy -c infra/kamal/deploy.web.yml        --version "$V"
kamal deploy -c infra/kamal/deploy.seller-web.yml --version "$V"
kamal deploy -c infra/kamal/deploy.admin-web.yml  --version "$V"
```

Deploy the API first (the hook migrates the database). Useful commands:

```sh
kamal app logs -c infra/kamal/deploy.yml --roles worker
kamal app exec -c infra/kamal/deploy.yml --primary --roles api --version "$V" "node dist/migrate.js"
kamal accessory logs postgres -c infra/kamal/deploy.yml
```

## Images

- **API/worker** (`api.Dockerfile`): `turbo prune @toumun/api --docker` → `pnpm install --frozen-lockfile` (the pruned
  `pnpm-workspace.yaml` keeps `allowBuilds`, `minimumReleaseAge`, `trustPolicy`, `blockExoticSubdeps`) → esbuild
  bundle via `infra/docker/bundle-api.mjs` (workspace packages export TypeScript source, so they are bundled in; npm
  packages stay external) → `pnpm deploy --prod` with a hoisted `node_modules` → `node:26-slim` runtime as user `node`.
  Commands: `node dist/server.js` (default), `node dist/worker.js`, `node dist/migrate.js`. Local-disk media
  (`STORAGE_DRIVER=local`) goes to `/data` (volume `neikart_api_data`); staging is configured for S3/R2.
- **Next sites** (`next.Dockerfile`, `--build-arg APP=web|seller-web|admin-web --build-arg PORT=...`): standalone output,
  `NEXT_PUBLIC_*` as build args only (they end up in the browser bundle — never put secrets there), server-only env
  (`API_URL`, `SENTRY_DSN`, `.well-known` app ids) at run time. Runs `node apps/$APP/server.js` as user `node`.

`pnpm install` in the images runs with the repo's normal supply-chain settings (only `allowBuilds` packages run install scripts).

## Open items

- Postgres extensions come from `infra/postgres/init/001-extensions.sql`, which only runs on an **empty** data volume.
- Backups for `neikart_pgdata` are not set up yet (see `infra/runbooks/`).
- Next sites call the API over its public URL (`API_URL`); switch to the internal network if latency matters.
