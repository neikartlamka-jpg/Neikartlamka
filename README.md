# NEIKart

**NEIKart** is an online marketplace for local shops in Churachandpur (Lamka), Manipur.

Customers can buy from many local shops in a single order. Each shop packs its own part, and delivery is by pincode, with 1-hour delivery inside Lamka town. Customers pay by UPI, card or cash on delivery.

> Customers and sellers only ever see the name **NEIKart**. Inside the code the project keeps its original name, `toumun-bazaar`, and the packages are named `@toumun/*`.

---

## Contents

- [What's included](#whats-included)
- [How it is built](#how-it-is-built)
- [Project layout](#project-layout)
- [Getting started](#getting-started)
- [Running the apps](#running-the-apps)
- [Admin panel](#admin-panel)
- [Quality checks](#quality-checks)
- [Security](#security)
- [Going live](#going-live)
- [License](#license)
- [Made by](#made-by)

---

## What's included

| App | Who uses it | What it does |
| --- | --- | --- |
| **Customer website** (`apps/web`) | Shoppers | Browse shops and products, search, cart, checkout, order tracking, returns, account |
| **Seller website** (`apps/seller-web`) | Shop owners and riders | Shop sign-up and KYC, products, stock, orders, promotions, reports, earnings, rider mode |
| **Admin panel** (`apps/admin-web`) | The NEIKart team | Approvals, sellers, orders, customers, payments and payouts, delivery, marketing, website content, staff, audit log |
| **API and worker** (`apps/api`) | All apps | Business logic, payments, notifications and timed background jobs |
| **Customer app** (`apps/customer-app`) | Shoppers | Android and iOS app (Expo) |
| **Seller app** (`apps/seller-app`) | Shop owners and riders | Android and iOS app (Expo), with rider mode |

**Main features**

- One cart for many shops, with prices always worked out on the server
- Phone sign-in by SMS code, email and password, Google sign-in and passkeys
- Online payments through Cashfree, plus cash on delivery
- Shop payouts, with commission and GST invoices, TCS and TDS
- Live delivery tracking and 1-hour delivery in town
- Notifications by SMS, email, WhatsApp and push
- English and Hindi
- Consumer-protection pages built in: seller details, grievance officer, return policy, and the lowest price in the last 30 days

---

## How it is built

| Part | Technology |
| --- | --- |
| Websites | Next.js 16, React, Tailwind CSS |
| Phone apps | Expo (React Native) |
| API | Hono and oRPC (contract-first), Zod |
| Database | PostgreSQL 18 with PostGIS, Drizzle ORM |
| Cache and rate limits | Valkey |
| Background jobs | pg-boss |
| Sign-in | Better Auth |
| Payments | Cashfree (payment gateway and payouts) |
| Monorepo | Turborepo and pnpm |
| Hosting | Docker and Kamal on a VPS, behind Cloudflare |

---

## Project layout

```
apps/
  web/            customer website
  seller-web/     seller website
  admin-web/      admin panel
  api/            API server and background worker
  customer-app/   customer phone app
  seller-app/     seller and rider phone app

packages/
  contracts/      API types shared by every app
  domain/         business rules (pricing, fees, order states)
  db/             database schema, migrations and seed
  auth/           sign-in setup
  api-client/     typed API client
  i18n/           English and Hindi text
  ui-web/         shared website components
  ui-native/      shared app components
  tokens/         colours, spacing and type
  utils/          small shared helpers
  config/         shared TypeScript and lint settings

infra/
  kamal/          deploy settings
  docker/         container images
  server/         server hardening scripts
  backup/         encrypted backups and restore drill
  runbooks/       what to do when something goes wrong
  observability/  logs and monitoring

e2e/              browser tests (Playwright) and app tests (Maestro)
```

---

## Getting started

### You need

- **Node 26** (the version is in `.nvmrc`)
- **pnpm 12**: run `corepack enable`
- **Docker**: runs the database, cache and test mail inbox

### First-time setup

```sh
pnpm install                  # install everything
cp .env.example .env          # create your settings file
```

Open `.env` and set at least `BETTER_AUTH_SECRET` to any random text of 32 characters or more. Every setting is explained in `.env.example`.

```sh
pnpm db:up                    # start Postgres, Valkey and Mailpit in Docker
pnpm db:migrate               # create the database tables
pnpm db:seed                  # add starter data for local work
```

---

## Running the apps

Run each command in its own terminal:

```sh
pnpm dev:web                  # customer website + API
pnpm dev:seller               # seller website
pnpm dev:admin                # admin panel
pnpm worker                   # background jobs
```

| What | Address |
| --- | --- |
| Customer website | http://localhost:3000 |
| Seller website | http://localhost:3001 |
| Admin panel | http://localhost:3002 + your `ADMIN_BASE_PATH` |
| API | http://localhost:4000 |
| Test mail inbox (Mailpit) | http://localhost:8025 |

**In local development**
- No SMS is sent. The sign-in code is shown on the sign-in screen.
- Without Cashfree keys, checkout uses a built-in payment simulator.
- All emails land in Mailpit.

**Phone apps**

```sh
pnpm --filter @toumun/customer-app dev
pnpm --filter @toumun/seller-app dev
```

---

## Admin panel

- The admin panel lives at a private address set by `ADMIN_BASE_PATH`.
- Staff sign in with **email and password plus an authenticator code**. There is no public sign-up. The owner adds staff from inside the panel.
- The owner account comes from `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` in `.env`. Only a hash of the password is stored. To make one:

  ```sh
  pnpm --filter @toumun/api admin:hash
  ```

- Repeated wrong passwords lock sign-in for a while.
- Sensitive actions such as payouts ask staff to confirm it's them again.
- Every decision is written to a tamper-evident audit log.
- Press `Ctrl K` or `/` anywhere in the panel to search orders, shops, products and customers.

---

## Quality checks

```sh
pnpm lint                     # code style
pnpm typecheck                # TypeScript
pnpm test                     # unit and API tests
pnpm build                    # production build
pnpm e2e                      # browser tests against the running apps
```

- The API tests use their own database: your database name with `_test` added. They wipe and rebuild it on every run, and they refuse to run on any database whose name doesn't end in `_test`.
- Business rules in `packages/domain` must keep at least 90% test coverage.
- Every pull request runs the same checks in GitHub Actions (`.github/workflows/ci.yml`).

**Git hooks** (optional). Turn them on once with `pnpm hooks:install`.
- Before each commit: a formatting check.
- Before each push: lint and typecheck.

---

## Security

- Each shop can only see its own data. This is enforced in the code and again in the database with row-level security.
- Prices, fees and totals are always worked out on the server.
- Payment webhooks are checked by signature and processed once only.
- Sign-in codes are rate-limited, with a bot check and an SMS kill switch.
- Strict security headers and a Content Security Policy are set on every site.
- Uploaded images are re-encoded. KYC documents are private and never public.
- Every pull request runs scans: Semgrep, gitleaks, Trivy, an SBOM, a ZAP scan and zizmor (`.github/workflows/security.yml`).
- Secrets live only in `.env` or the server's secret store, never in this repository.

---

## Going live

1. Fill in every production setting listed in `.env.example`: sign-in secret, Cashfree, MSG91 (SMS), email (SMTP), Cloudflare Turnstile, storage and site addresses.
2. Prepare the server with the scripts in `infra/server/`.
3. Deploy with Kamal using the files in `infra/kamal/`.
4. Turn on the daily encrypted backups in `infra/backup/` and run a restore drill.
5. Put the sites behind Cloudflare.

Run the worker next to the API from the same build: `node apps/api/dist/worker.js`.

---

## License

Copyright © 2026 **BTechWaleTech** ([btechwaletech.in](https://btechwaletech.in/)). All rights reserved.

This is proprietary software. It may not be copied, changed, shared or used without written permission from BTechWaleTech. See [LICENSE](LICENSE) for the full terms.

---

## Made by

Designed and built by **[BTechWaleTech](https://btechwaletech.in/)**.

- **Santosh** ([@Santoshsharm07](https://github.com/Santoshsharm07))
- **Ankur**
