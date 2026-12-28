import { z } from "zod";

/** "true"/"1"/"yes" → true; anything else (or unset) → false. */
const flag = z
  .string()
  .optional()
  .transform((v) => ["true", "1", "yes", "on"].includes((v ?? "").trim().toLowerCase()));

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().url(),
  VALKEY_URL: z.string().optional(),
  /** Per-procedure API rate limits (lib/rate-limit.ts). "off" only for load tests; always off under NODE_ENV=test. */
  RATE_LIMIT: z.enum(["on", "off"]).default("on"),
  WEB_URL: z.string().url().default("http://localhost:3000"),
  SELLER_WEB_URL: z.string().url().default("http://localhost:3001"),
  ADMIN_URL: z.string().url().default("http://localhost:3002"),
  /** Shared with the three websites' servers so the API can trust the shopper address they pass on (rate limits). */
  INTERNAL_API_TOKEN: z.string().min(32).optional(),
  /**
   * Which proxy headers carry the visitor's real address (rate limits, sign-in lockouts, audit log). Clients can
   * set these headers themselves, so they are trusted only when the API is reachable through that proxy alone:
   *  - "cloudflare": CF-Connecting-IP (the API only accepts traffic from Cloudflare);
   *  - "proxy": the last X-Forwarded-For entry, the one our own reverse proxy (Caddy/nginx) appends;
   *  - "none" (default): no header; the address of the connection itself.
   */
  TRUSTED_PROXY: z.enum(["cloudflare", "proxy", "none"]).default("none"),
  /** The admin panel's hidden path (must match the admin web build's ADMIN_BASE_PATH). Used for links in staff emails. */
  ADMIN_BASE_PATH: z
    .string()
    .regex(/^\/[A-Za-z0-9_-]{4,64}$/)
    .default("/adminowner"),
  API_URL: z.string().url().default("http://localhost:4000"),
  BETTER_AUTH_SECRET: z.string().min(32),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Sign in with Apple (iOS apps). Comma-separated app bundle ids whose Apple identity tokens are accepted. Blank → Apple sign-in is off. */
  APPLE_BUNDLE_IDS: z.string().optional(),
  /** Apple Services ID and client-secret JWT: only for the web redirect flow (not used by the apps' native sign-in). */
  APPLE_CLIENT_ID: z.string().optional(),
  APPLE_CLIENT_SECRET: z.string().optional(),
  /** Cloudflare Turnstile (invisible check before an OTP is sent or an email account is created on the websites). Blank → skipped. */
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET_KEY: z.string().optional(),
  /** "hibp": also check new passwords against Have I Been Pwned (only a 5-character hash prefix is sent). */
  PASSWORD_BREACH_CHECK: z.enum(["off", "hibp"]).optional().or(z.literal("").transform(() => undefined)),
  /** SMS budget (phase1plan.md "Protection of the SMS budget"). Sign-in codes and delivery codes are never blocked by the cap. */
  SMS_DAILY_CAP_RUPEES: z.coerce.number().positive().default(500),
  SMS_COST_PAISE: z.coerce.number().int().positive().default(25),
  /** More SMS than this to one number prefix (+91 and the first 5 digits) in an hour alerts the admins (SMS pumping). */
  SMS_SPIKE_PER_PREFIX_HOUR: z.coerce.number().int().positive().default(30),
  /** Cashfree Payments (checkout, refunds, payment links). Blank → the built-in payment simulator (docs/adr/011). */
  CASHFREE_APP_ID: z.string().optional(),
  CASHFREE_SECRET_KEY: z.string().optional(),
  CASHFREE_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  /** Cashfree signs webhooks with the PG secret key; set this only to verify with a different key. Blank → CASHFREE_SECRET_KEY. */
  CASHFREE_WEBHOOK_SECRET: z.string().optional(),
  /** clamd for KYC document scanning (lib/virus-scan.ts). Blank: not scanned (development). */
  CLAMAV_HOST: z.string().optional(),
  CLAMAV_PORT: z.string().optional(),
  /** While rotating: the old webhook secret, still accepted until removed (docs/runbooks: secret rotation). */
  CASHFREE_WEBHOOK_SECRET_PREVIOUS: z.string().optional(),
  /** Cashfree Payouts (seller bank-account check and transfers). Blank → payout accounts stay unverified until an admin checks them. */
  CASHFREE_PAYOUT_CLIENT_ID: z.string().optional(),
  CASHFREE_PAYOUT_CLIENT_SECRET: z.string().optional(),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  MSG91_SENDER_ID: z.string().optional(),
  MSG91_SELLER_NEW_ORDER_TEMPLATE_ID: z.string().optional(),
  MSG91_ADMIN_SALE_TEMPLATE_ID: z.string().optional(),
  /** DLT template for "your shop application was approved / needs changes / not approved" (phase1plan.md 9.6). */
  MSG91_SELLER_DECISION_TEMPLATE_ID: z.string().optional(),
  /** Customer order SMS (phase1plan.md 9.6): placed, out for delivery (##code##), delivered, refund sent. Blank → console. */
  MSG91_ORDER_PLACED_TEMPLATE_ID: z.string().optional(),
  MSG91_OUT_FOR_DELIVERY_TEMPLATE_ID: z.string().optional(),
  MSG91_DELIVERED_TEMPLATE_ID: z.string().optional(),
  MSG91_REFUND_TEMPLATE_ID: z.string().optional(),
  /** Shared secret in the MSG91 delivery-report webhook URL (?secret=…). Blank → /webhooks/msg91 answers 404. */
  MSG91_WEBHOOK_SECRET: z.string().optional(),
  MSG91_WEBHOOK_SECRET_PREVIOUS: z.string().optional(),
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default("NEIKart <orders@toumunbazaar.in>"),
  SUPPORT_EMAIL: z.string().optional(),
  /** The grievance officer's address: escalated grievances are emailed here (blank → SUPPORT_EMAIL). */
  GRIEVANCE_OFFICER_EMAIL: z.string().optional(),
  /** Comma-separated addresses that get a sale alert when a seller marks an order ready. */
  ADMIN_ALERT_EMAILS: z.string().optional(),
  /** The owner's admin account (email + password sign-in to the admin panel). Only the hash is stored: `pnpm --filter @toumun/api admin:hash`. */
  ADMIN_EMAIL: z.email().optional(),
  ADMIN_PASSWORD_HASH: z
    .string()
    .regex(
      /^[0-9a-f]{32}:[0-9a-f]{128}$/,
      "ADMIN_PASSWORD_HASH must come from `pnpm --filter @toumun/api admin:hash`",
    )
    .optional(),
  /**
   * Development and tests only: the owner's authenticator-app secret (base32, 16–64 characters), provisioned at API
   * start so automated sign-in (e2e, crawlers) can compute the 6-digit code. Refused in production, where the owner
   * sets up their own authenticator on first sign-in. Print the current code: `pnpm --filter @toumun/api admin:code`.
   */
  ADMIN_TOTP_SECRET: z
    .string()
    .regex(/^[A-Z2-7]{16,64}$/, "ADMIN_TOTP_SECRET must be base32 (A-Z, 2-7), 16 to 64 characters")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  /** Parent domain for cookies shared across the shop, seller and admin sites in production. */
  COOKIE_DOMAIN: z.string().optional(),
  /** Passkeys: the domain they are bound to. Blank → COOKIE_DOMAIN, else the shop site's host ("localhost" in dev). Can't change later without losing every passkey. */
  PASSKEY_RP_ID: z.string().optional(),
  /** Passkeys: comma-separated site origins allowed to use them. Blank → WEB_URL and SELLER_WEB_URL. */
  PASSKEY_ORIGINS: z.string().optional(),
  /**
   * Passkeys in the phone apps. Android apps sign in from `android:apk-key-hash:<cert hash>`, made from these
   * release-key SHA-256 fingerprints (Play Console → App signing; the websites' assetlinks.json lists the same).
   * Blank → no Android app passkeys.
   */
  ANDROID_SHA256_CERT_FINGERPRINTS: z.string().optional(),
  SELLER_ANDROID_SHA256_CERT_FINGERPRINTS: z.string().optional(),
  /** Apple Team ID (10 characters). With a public PASSKEY_RP_ID it turns on iPhone app passkeys (webcredentials). */
  APPLE_TEAM_ID: z.string().optional(),
  /** Android SMS Retriever: the apps' 11-character hashes, comma-separated (customer, seller). Goes in the OTP SMS (lib/otp-sms.ts). */
  ANDROID_SMS_APP_HASH: z.string().optional(),
  MEDIA_DIR: z.string().default(new URL("../.media", import.meta.url).pathname),
  /** Private folder for seller papers (PAN, address proof). Never served over HTTP. */
  KYC_DIR: z.string().default(new URL("../.kyc", import.meta.url).pathname),
  /** Audit chain anchors on local disk (development; production uses S3_AUDIT_BUCKET). */
  AUDIT_DIR: z.string().default(new URL("../.audit-anchors", import.meta.url).pathname),
  /** Where product photos and seller papers live: this machine's disk, or an S3-compatible bucket (R2, S3, MinIO). */
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  /** Public base for product photos (the CDN in front of S3_BUCKET in production). */
  MEDIA_PUBLIC_URL: z.string().url().optional(),
  /** Leave blank for AWS S3; set for R2 (https://<account>.r2.cloudflarestorage.com) or MinIO. */
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  /** Private bucket for seller papers. Never public: read only through /admin/kyc/:id. */
  S3_KYC_BUCKET: z.string().optional(),
  /** Write-once bucket (R2 bucket lock / S3 object lock, India) for the hourly audit chain anchors (lib/audit-anchor.ts). */
  S3_AUDIT_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  WHATSAPP_ENABLED: flag,
  WHATSAPP_PHONE_ID: z.string().optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_ORDER_TEMPLATE: z.string().default("order_update"),
  /** Meta app secret (X-Hub-Signature-256) and webhook verify token. Blank → /webhooks/whatsapp answers 404. */
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_APP_SECRET_PREVIOUS: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  /** Optional: only needed when "enhanced push security" is on in the Expo project. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /**
   * Browser push for the admin panel's sale alerts (VAPID key pair, made once with
   * `pnpm --filter @toumun/api exec web-push generate-vapid-keys`). Blank → the panel hides "Turn on push alerts".
   */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** Who the push services can contact: a mailto: or https: URL. Blank → the admin site's https address, else EMAIL_FROM. */
  VAPID_SUBJECT: z.string().optional(),
  SENTRY_DSN: z.string().url().optional(),
  BETTER_STACK_HEARTBEAT_URL: z.string().url().optional(),
  /** Admin → System (phase2plan.md 4.17): the release being run, shown with the API's health. */
  RELEASE_VERSION: z.string().max(80).optional(),
  /** Admin → System: links out to the outside dashboards. Blank → the link is hidden. */
  SENTRY_DASHBOARD_URL: z.string().url().optional(),
  GRAFANA_DASHBOARD_URL: z.string().url().optional(),
  BETTER_STACK_STATUS_URL: z.string().url().optional(),
  BACKUP_DASHBOARD_URL: z.string().url().optional(),
  /**
   * When the last database backup finished (ISO time), for set-ups whose backups can't write the `backup` setting.
   * The `backup` setting ({ "lastAt": ISO time, "location": "…" }) wins when both are present.
   */
  BACKUP_LAST_AT: z.iso.datetime({ offset: true }).optional(),
});

/** A blank line such as `MEDIA_DIR=` in .env means "not set", so the default applies. */
const raw = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ""));
const parsed = Env.safeParse(raw);
if (!parsed.success) {
  console.error("Invalid environment:", z.treeifyError(parsed.error));
  process.exit(1);
}

export const env = parsed.data;

/**
 * Settings that only work together. A half-filled pair is refused at start-up in production (and S3 is refused
 * everywhere once chosen); in development it only warns and the integration stays on its fallback.
 */
const PAIRS: [string, string[]][] = [
  ["Google sign-in", ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]],
  ["Turnstile", ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]],
  ["Cashfree", ["CASHFREE_APP_ID", "CASHFREE_SECRET_KEY"]],
  ["Cashfree Payouts", ["CASHFREE_PAYOUT_CLIENT_ID", "CASHFREE_PAYOUT_CLIENT_SECRET"]],
  ["MSG91 OTP", ["MSG91_AUTH_KEY", "MSG91_OTP_TEMPLATE_ID"]],
  ["WhatsApp", ["WHATSAPP_PHONE_ID", "WHATSAPP_ACCESS_TOKEN"]],
  ["Admin browser push", ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"]],
];
const problems: string[] = [];
for (const [name, keys] of PAIRS) {
  const set = keys.filter((k) => Boolean(raw[k]));
  if (set.length > 0 && set.length < keys.length)
    problems.push(
      `${name}: set ${keys.filter((k) => !raw[k]).join(", ")} too (or clear ${set.join(", ")})`,
    );
}
if (env.STORAGE_DRIVER === "s3") {
  const missing = [
    "S3_BUCKET",
    "S3_KYC_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
    "MEDIA_PUBLIC_URL",
  ].filter((k) => !raw[k]);
  if (missing.length) {
    console.error(`Invalid environment: STORAGE_DRIVER=s3 needs ${missing.join(", ")}`);
    process.exit(1);
  }
  if (env.NODE_ENV === "production" && !env.S3_AUDIT_BUCKET)
    console.warn("[env] S3_AUDIT_BUCKET is not set: audit chain anchors stay on this server's disk only.");
  if (env.S3_BUCKET === env.S3_KYC_BUCKET) {
    console.error(
      "Invalid environment: S3_KYC_BUCKET must be a separate, private bucket (not S3_BUCKET)",
    );
    process.exit(1);
  }
}
if (env.NODE_ENV === "production" && env.ADMIN_TOTP_SECRET) {
  // A known authenticator secret next to the password would make the second step pointless.
  console.error("Invalid environment: ADMIN_TOTP_SECRET is for development and tests only. Remove it in production.");
  process.exit(1);
}
// Production must say how visitor addresses arrive: with "none" behind a proxy every visitor shares one address, so one
// person's wrong sign-in codes would lock out all staff. Set "none" explicitly when the API really faces the internet.
if (env.NODE_ENV === "production" && !raw.TRUSTED_PROXY)
  problems.push('TRUSTED_PROXY: set "cloudflare", "proxy" or "none" (how the visitor address reaches the API)');
if (problems.length) {
  if (env.NODE_ENV === "production") {
    console.error(`Invalid environment:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  if (env.NODE_ENV === "development")
    console.warn(`[env] half-configured, using the fallback:\n  ${problems.join("\n  ")}`);
}
export const isProd = env.NODE_ENV === "production";
export const allowedOrigins = [env.WEB_URL, env.SELLER_WEB_URL, env.ADMIN_URL].map(
  (u) => new URL(u).origin,
);

/** A full link to an admin panel page, e.g. adminLink("/orders/…"). */
export const adminLink = (path = "/") =>
  `${new URL(env.ADMIN_URL).origin}${env.ADMIN_BASE_PATH}${path}`;

/** A real domain name (not localhost or an IP): only these can carry Apple/Android app associations. */
const PUBLIC_HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/;

/** "AB:CD:…" SHA-256 certificate fingerprints → the origins Android apps report to WebAuthn. */
export function androidPasskeyOrigins(...lists: (string | undefined)[]): string[] {
  const origins = lists
    .flatMap((l) => (l ?? "").split(","))
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f))
    .map(
      (f) =>
        `android:apk-key-hash:${Buffer.from(f.replace(/:/g, ""), "hex").toString("base64url")}`,
    );
  return [...new Set(origins)];
}

const passkeyRpID =
  env.PASSKEY_RP_ID?.trim() ||
  env.COOKIE_DOMAIN?.trim().replace(/^\./, "") ||
  new URL(env.WEB_URL).hostname;
const androidAppOrigins = androidPasskeyOrigins(
  env.ANDROID_SHA256_CERT_FINGERPRINTS,
  env.SELLER_ANDROID_SHA256_CERT_FINGERPRINTS,
);
const siteOrigins = env.PASSKEY_ORIGINS
  ? env.PASSKEY_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean)
  : [new URL(env.WEB_URL).origin, new URL(env.SELLER_WEB_URL).origin];

/**
 * Where the phone apps may use passkeys (GET /auth/options). iPhone apps report `https://<rpID>` and need the
 * shop site's apple-app-site-association to list them (APPLE_TEAM_ID); Android apps need the fingerprints.
 */
export const nativePasskeys = {
  rpId: passkeyRpID,
  ios: PUBLIC_HOST.test(passkeyRpID) && /^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID?.trim() ?? ""),
  android: PUBLIC_HOST.test(passkeyRpID) && androidAppOrigins.length > 0,
};

/**
 * Staff passkeys (the admin panel's second step after the password): the admin site's own relying party, so they
 * never appear on or work for the shop site. Changing ADMIN_URL's host later means staff add their passkeys again
 * (their authenticator app keeps working meanwhile).
 */
export const staffPasskeyConfig = {
  rpID: new URL(env.ADMIN_URL).hostname,
  origins: [new URL(env.ADMIN_URL).origin],
};

/** WebAuthn relying party shared by the shop and seller sites and the phone apps (the admin panel keeps its own sign-in). */
export const passkeyConfig = {
  rpID: passkeyRpID,
  origins: [
    ...new Set([
      ...siteOrigins,
      ...(nativePasskeys.ios ? [`https://${passkeyRpID}`] : []),
      ...(nativePasskeys.android ? androidAppOrigins : []),
    ]),
  ],
};
