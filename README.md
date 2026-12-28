# NEIKart

Customers and sellers see the name NEIKart. The code keeps its original project name, `toumun-bazaar`, and the `@toumun/*` package names.

NEIKart is a marketplace for shops in Churachandpur (Lamka), Manipur. Customers order from several local shops in one cart, and each shop packs its own parcel. Delivery is by pincode, with 1-hour delivery in Lamka town. Customers pay by UPI, card or cash on delivery.

| App                 | What it is                                                                | Local address                            |
| ------------------- | ------------------------------------------------------------------------- | ---------------------------------------- |
| `apps/web`          | Customer website                                                          | http://localhost:3000                    |
| `apps/seller-web`   | Seller website: onboarding, orders, products, stock, earnings, rider mode | http://localhost:3001                    |
| `apps/admin-web`    | Admin panel: approvals, sellers, orders, customers, delivery charges      | http://localhost:3002/adminowner/signin |
| `apps/api`          | API (Hono + oRPC) and background worker                                   | http://localhost:4000                    |
| `apps/customer-app` | Customer Android app (Expo)                                               | `pnpm --filter @toumun/customer-app dev` |
| `apps/seller-app`   | Seller and rider Android app (Expo)                                       | `pnpm --filter @toumun/seller-app dev`   |

The shared code lives in `packages/`:

- `contracts`: API types
- `domain`: business rules
- `db`: schema, migrations and seed
- `auth`
- `ui-web` and `ui-native`
- `tokens`
- `utils`


## Requirements

- Node 26 (see `.nvmrc`) and pnpm 12 (`corepack enable`)
- Docker, for Postgres with PostGIS, Valkey, Mailpit and MinIO

## First run

```sh
pnpm install
cp .env.example .env          # then fill in BETTER_AUTH_SECRET (any 32+ characters)
pnpm db:up                    # Postgres on 5433, Valkey on 6380, Mailpit on 8025
pnpm db:migrate
pnpm db:seed                  # demo shops, products, customers, a rider and an admin
```

## Running it

Run each of these in its own terminal:

```sh
pnpm dev:web                  # customer website + API
pnpm --filter @toumun/seller-web dev
pnpm --filter @toumun/admin-web dev    # or pnpm dev:admin (admin panel + API)
pnpm worker                   # timed jobs: unpaid orders, accept deadline, refunds, late deliveries
```

### Signing in during development

There are no SMS keys in development. Enter one of the demo numbers below and ask for a code. Then read the code at
`http://localhost:4000/dev/otp?phone=%2B919800000101`.

| Who                        | Phone                    |
| -------------------------- | ------------------------ |
| Customer                   | +91 98000 00001          |
| Shop owners (8 demo shops) | +91 98000 00101 to 00108 |
| Rider                      | +91 98000 00200          |
| Admin (phone, any site)    | +91 98000 00300          |

Any other number signs in as a new customer. From the seller website, it can apply to open a shop.

### The admin panel

The admin panel (http://localhost:3002/adminowner/signin; the path comes from `ADMIN_BASE_PATH`) signs in with email and password, not phone OTP. The account comes from
`ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` in `.env`; the API creates or updates it on start. There is no staff sign-up.
Only the hash is stored. Make one with:

```sh
pnpm --filter @toumun/api admin:hash          # asks for the password twice, hidden; prints the hash
```

Five failed tries from one address, or against one email, lock sign-in for 15 minutes. Failed tries are logged
without the password. Every decision in the panel (approvals, rejections, status changes, delivery charges, seller
papers opened) is written to `audit_logs` with the staff member's name.

What it covers: an overview with today's sales against the same time last week and the queues waiting for a decision;
seller applications with their papers (served only to admins, through `/admin/kyc/:id`); product approval, including
edits to live products; shop offers; every order with its timeline and the moves the order state machine allows an
admin; customers, riders and refunds; delivery charges per shop, cash-on-delivery rules and business details.
Press `Ctrl K` (or `/`) anywhere to search orders, shops, products and customers.

Two development-only routes from before the admin panel still exist, for scripted demos:

- `POST /dev/approve-my-shop` approves the signed-in person's shop application. The onboarding page has a button for it.
- `POST /dev/approve-my-products` approves their products that are waiting for review.

Without Cashfree keys, checkout uses a built-in payment simulator. Emails go to Mailpit at http://localhost:8025.

## Checks

```sh
pnpm lint
pnpm typecheck
pnpm test                     # unit tests and API integration tests
pnpm build
pnpm e2e                      # browser tests (Playwright) against the running dev servers and demo data
```

The API tests use a separate database: the dev database name with `_test` added. They wipe it, migrate it and seed it on every run, and they refuse to run against any database whose name doesn't end in `_test`. The same steps run in CI (`.github/workflows/ci.yml`) on every pull request.

The `domain` package's tests fail if coverage drops below 90% (`packages/domain/vitest.config.ts`). Mobile flows (Maestro) are in `e2e/mobile` — see its README.

### Commit hooks

Git hooks live in `.githooks/` (no extra packages). Turn them on once, after `git init` or cloning:

```sh
pnpm hooks:install            # git config core.hooksPath .githooks
```

- `pre-commit`: Prettier check on the staged files.
- `pre-push`: `pnpm lint && pnpm typecheck`.

Skip them once with `--no-verify`.

## Production settings

Every setting is listed in `.env.example`, grouped by topic. These must be set before launch:

- `BETTER_AUTH_SECRET`
- Cashfree keys (PG + Payouts); webhooks are signed with the PG secret key
- MSG91 keys and DLT template ids, for SMS sign-in codes
- SMTP, for invoices and sale alerts
- the public site addresses
- `MEDIA_DIR` and `KYC_DIR`, on persistent disks

KYC documents are stored privately and must never be served from the public media location.

Run the worker next to the API, as a second process from the same build: `node apps/api/dist/worker.js`.

## License

Copyright © 2026 BTechWaleTech (https://btechwaletech.in/). All rights reserved.

This is proprietary software. It may not be copied, changed, shared or used without written permission from BTechWaleTech. See [LICENSE](LICENSE).

## Made by

Built by [BTechWaleTech](https://btechwaletech.in/).

- Santosh ([@santoshsharm07](https://github.com/santoshsharm07))
- Ankur
