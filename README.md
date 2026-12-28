# NEIKart

**NEIKart** is an online marketplace for local shops in Churachandpur (Lamka), Manipur.

It brings the town's shops onto one website and one app. People can order from many shops at once and get their things delivered to their door, often within an hour. Shops get a simple way to sell online without building their own website.

---

## The idea

Most local shops in Lamka have no online presence, and customers have to visit several shops to buy what they need. NEIKart fixes both:

- **Customers** browse every shop in one place, fill one cart, pay once, and track their order live.
- **Shops** list their products, receive orders on their phone, and get paid straight to their bank account.
- **Riders** pick up parcels from shops and deliver them, with the route on their phone.
- **The NEIKart team** approves shops and products, watches orders and payments, and supports everyone from one admin panel.

---

## Who uses it

| | What they can do |
| --- | --- |
| **Customers** | Browse and search shops and products, buy from many shops in one order, pay by UPI, card or cash on delivery, track deliveries live, ask for returns and refunds, save addresses, use the site in English or Hindi |
| **Shop owners** | Sign up and complete KYC, add products and stock, accept and pack orders, run offers, see sales reports and earnings, get payouts to their bank |
| **Riders** | See nearby delivery jobs, take a job, follow the route, mark pickup and delivery, collect cash on delivery |
| **NEIKart team** | Approve shops and products, manage orders, customers, riders, payments, payouts, refunds, delivery charges, marketing, website content and staff, with a full audit log |

---

## The apps

| App | For | Platform |
| --- | --- | --- |
| Customer website | Shoppers | Web |
| Customer app | Shoppers | Android and iOS |
| Seller website | Shop owners and riders | Web |
| Seller app | Shop owners and riders | Android and iOS |
| Admin panel | The NEIKart team | Web (works on phones too) |
| API and background worker | Powers all of the above | Server |

---

## How an order works

1. The customer adds products from one or more shops to the cart.
2. At checkout they choose an address and pay online or choose cash on delivery.
3. Each shop gets its part of the order and accepts it within a set time.
4. The shop packs its parcel, and a rider picks it up.
5. The customer follows the rider live on a map until the parcel arrives.
6. After delivery the customer can review the shop or ask for a return.
7. The shop's earnings, after commission and taxes, are paid out to its bank account.

If a shop doesn't accept in time, or an online payment isn't completed, the order is cancelled automatically and any money taken is refunded.

---

## Key features

**Shopping**
- One cart across many shops, with prices always worked out on the server
- Search with filters: category, price, brand, country of origin, new or second-hand
- 1-hour delivery in Lamka town, and pincode-based delivery beyond it
- Coupons, shop offers and clearly labelled sponsored products

**Payments and money**
- Online payments through Cashfree (UPI, cards, net banking) and cash on delivery
- Automatic refunds
- Shop payouts with commission invoices, GST, TCS and TDS handled
- Daily checks that every payment matches its order

**Sign-in and accounts**
- Phone sign-in with an SMS code, email and password, Google sign-in, and fingerprint or face sign-in (passkeys)
- Guest checkout with a single phone check
- Download your data or delete your account at any time

**Notifications**
- Order updates by SMS, email, WhatsApp and app notifications
- Instant sale alerts for shop owners

**Trust and law**
- Seller name, address, GSTIN and contact shown on every product
- The lowest price in the last 30 days shown on products
- Grievance officer, return and refund policy, and terms published on the site
- Consent recorded for every user at sign-up
- Built to follow India's consumer-protection, e-commerce and data-protection rules

---

## Security

Security was built in from the start and then tested on purpose.

- Each shop can only see its own data. This is enforced in the code and again inside the database.
- Prices, fees and totals can't be changed from the browser or the app.
- Payments are checked by signature and processed once only.
- Sign-in is protected by rate limits, a bot check and an SMS kill switch against SMS fraud.
- Staff sign in with an authenticator code, and sensitive actions need a second confirmation.
- Every admin action is written to a tamper-evident audit log.
- Uploaded files are scanned and cleaned, and KYC documents are never public.
- Automatic security scans run on every change, and the data is backed up daily with encryption.
- An internal penetration test was carried out, and every issue found was fixed and retested.

---

## Built with

| Part | Technology |
| --- | --- |
| Websites | Next.js, React, Tailwind CSS |
| Phone apps | Expo (React Native), one codebase for Android and iOS |
| API | Hono and oRPC, TypeScript |
| Database | PostgreSQL with PostGIS for maps and delivery areas |
| Cache | Valkey |
| Payments | Cashfree |
| Hosting | Docker on a VPS in India, behind Cloudflare |

All the apps share the same business rules, types, text and design system, so a feature works the same on the web, Android and iOS.

---

## Project structure

```
apps/       the six apps: customer website, seller website, admin panel,
            API and worker, customer app, seller app
packages/   shared code: business rules, database, sign-in, API types,
            English and Hindi text, design system, UI components
infra/      deployment, server hardening, backups and incident runbooks
e2e/        automated tests for the websites and apps
```

---

## License

Copyright © 2026 **BTechWaleTech** ([btechwaletech.in](https://btechwaletech.in/)). All rights reserved.

This is proprietary software. It may not be copied, changed, shared or used without written permission from BTechWaleTech. See [LICENSE](LICENSE) for the full terms.

---

## Made by

Designed and built by **[BTechWaleTech](https://btechwaletech.in/)**.

- **Santosh** ([@Santoshsharm07](https://github.com/Santoshsharm07))
- **Ankur** ([@ankurO7](https://github.com/ankurO7))
