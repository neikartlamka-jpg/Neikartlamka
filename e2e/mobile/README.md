# Mobile end-to-end flows (Maestro)

[Maestro](https://maestro.mobile.dev) flows for the two Expo apps, run against **development builds**
(expo-dev-client) on an Android emulator or iOS simulator.

| Flow | App | What it does |
| --- | --- | --- |
| `customer-app/place-cod-order.yaml` | customer app (`in.toumunbazaar.app`) | Categories → Grocery & staples → Rice & grains → *Aromatic black rice* → Add to cart → Buy now (cart) → checkout (signs in here if needed) → **Cash on delivery** → Place order → "Order placed!" |
| `seller-app/accept-and-pack.yaml` | seller app (`in.toumunbazaar.seller`) | Signs in as the Lalmuanpuii Store owner if needed → Orders → **Accept order** → Preparing → **Mark as packed** → sees "Packed" / "Ready for pickup" |

**Run order matters:** the customer flow places a cash-on-delivery order at Lalmuanpuii Store, then the seller flow
accepts and packs that order (the newest order on each tab). Run the seller flow on its own and it has
nothing to accept.

```
e2e/mobile/
  customer-app/place-cod-order.yaml
  seller-app/accept-and-pack.yaml
  subflows/sign-in-customer.yaml   # phone + OTP, only run when the sign-in screen shows
  subflows/sign-in-seller.yaml
  scripts/dev-otp.js               # reads the code from the API's dev outbox (GET /dev/otp)
  scripts/dev-client-link.js       # builds the "load this Metro bundle" deep link for the dev build
```

## Demo data

From `packages/db/src/seed` (`pnpm db:reset`):

- Customer: **+91 98000 00001** (Ruth Lalremsiami), with a saved "Home" address in Bungmual.
- Shop owner: **+91 98000 00101** (Lalmuanpuii Store, which sells "Aromatic black rice", ₹220).

Sign-in is a phone OTP. In development the API keeps the last code per number and serves it at
`GET {API}/dev/otp?phone=%2B91…` → `{"code": "123456" | null}`; `scripts/dev-otp.js` reads it. The API sends
**about one code a minute per number**, so sign-in is a separate subflow that only runs when the sign-in screen
is showing. The flows use `launchApp` **without** `clearState`, so after the first run the apps stay signed in and
the sign-in step is skipped.

## 1. Start the dev stack

From the repo root:

```sh
pnpm db:up            # Postgres, Valkey, Mailpit, MinIO (docker compose)
pnpm db:reset         # fresh schema + demo seed (run again for a clean slate)
pnpm --filter @toumun/api dev   # API on http://localhost:4000 (development mode, so /dev/otp exists)
```

The apps read `EXPO_PUBLIC_API_URL` (see `apps/*/.env`); the default `http://10.0.2.2:4000` is how the
**Android emulator** reaches `localhost:4000` on your computer. On the **iOS simulator** use
`EXPO_PUBLIC_API_URL=http://localhost:4000` instead.

## 2. Install the development builds

Both apps have `expo-dev-client` and an EAS `development` profile (`developmentClient: true`).

Local build (needs Android Studio / Xcode). This also starts Metro:

```sh
cd apps/customer-app && npx expo run:android            # or: npx expo run:ios
cd apps/seller-app   && npx expo run:android --port 8082 # second Metro on another port
```

Or build in the cloud and install the result on the emulator/device:

```sh
cd apps/customer-app && eas build --profile development --platform android
cd apps/seller-app   && eas build --profile development --platform android
```

(The `development` profile builds for an iOS *device*; for the simulator use `npx expo run:ios`.)

## 3. Start Metro

If it isn't already running from `expo run`:

```sh
cd apps/customer-app && npx expo start --dev-client              # Metro on :8081
cd apps/seller-app   && npx expo start --dev-client --port 8082  # Metro on :8082
```

Each flow opens the dev build with a deep link
(`toumun://expo-development-client/?url=…` / `toumunseller://…`) so it loads the bundle from Metro without
tapping through the dev launcher. The phone-side Metro address defaults to `http://10.0.2.2:8081`; set it with
`-e METRO_URL=…`. For a build with the JS bundled in (e.g. the `preview` profile) pass `-e SKIP_DEV_CLIENT=true`.

## 4. Install Maestro and run

```sh
curl -fsSL "https://get.maestro.mobile.dev" | bash   # or: brew install mobile-dev-inc/tap/maestro
maestro --version
```

With the emulator running and both apps installed, from the repo root:

```sh
# 1) customer places a cash-on-delivery order
maestro test e2e/mobile/customer-app/place-cod-order.yaml

# 2) seller accepts and packs it (its Metro is on 8082)
maestro test -e METRO_URL=http://10.0.2.2:8082 e2e/mobile/seller-app/accept-and-pack.yaml
```

iOS simulator: `-e METRO_URL=http://localhost:8081` (and `…:8082` for the seller app).

Useful options:

| `-e` | Default | Meaning |
| --- | --- | --- |
| `API_URL` | `http://localhost:4000` | API as seen **from your computer**. `runScript` JavaScript runs inside the Maestro CLI, not on the phone, so this is *not* `10.0.2.2`. |
| `METRO_URL` | `http://10.0.2.2:8081` | Metro as seen **from the phone**. |
| `SKIP_DEV_CLIENT` | unset | `true` skips the dev-client deep link. |

`maestro studio` is handy for looking at the screen's element tree when a selector stops matching.

## Selectors

The flows match visible text or accessibility labels (Maestro's `text:` is a regular expression that must match
the whole string). A few things worth knowing when editing them:

- Bottom tab buttons on iOS read `"<label>, tab, n of N"`, hence patterns like `"Orders(, tab.*)?"`.
- On iOS a pressable row exposes one combined label (e.g. the payment row reads
  `"Cash on delivery. Pay the rider at your door…"`); on Android the inner text is also matchable.
- Amounts change, so buttons are matched with patterns such as `"Place order · .*"`.
- Two `testID`s exist only where text can't single an element out: `phone-input` (the mobile number field;
  "Mobile number" is also the tab and the field label) and `otp-input` (the 6-digit code boxes).

## Troubleshooting

- **"No sign-in code … rate-limited"**: a code was sent less than a minute ago. Wait a minute and run again.
- **Checkout button stays disabled / "Place order" never enables**: the cart has a problem the app shows in red
  (shop closed, item out of stock, address not serviceable). `pnpm db:reset` restores stock; check the shop's hours.
- **Seller flow finds no "Accept order"**: run the customer flow first, or the order was already accepted
  (each customer run places a new order).
- **Stuck on the dev launcher**: Metro isn't reachable at `METRO_URL` from the emulator; check the port and that
  `expo start` is running.
