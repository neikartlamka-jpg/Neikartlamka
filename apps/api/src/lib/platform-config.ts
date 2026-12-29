import { sql } from "drizzle-orm";
import type {
  AppSettings,
  BusinessSettings,
  MoneySettings,
  OrderSettings,
} from "@toumun/contracts";
import {
  CONTACT,
  evaluateFlags,
  mustUpdate,
  PAYMENT_FEE_DEFAULT_BPS,
  PAYMENT_FEE_MAX_BPS,
  type FlagRule,
  type FlagSubject,
  type PaymentFeeSnapshot,
} from "@toumun/domain";
import type { Db, Tx } from "../db";

/**
 * Settings the whole platform reads (phase2plan.md 4.15): feature flags, app versions + maintenance, business
 * details, money and order rules. Every reader goes through here so defaults live in one place. Flags and app
 * settings are cached for 30 seconds per process (they are read on every app start); saving clears the cache.
 */

type Exec = Db | Tx;
const TTL_MS = 30_000;

export const APP_KEY = "app";
export const ORDERS_KEY = "orders";
export const MONEY_KEY = "money";

/** Fixed: the unpaid-order cancel in jobs.ts (UNPAID_MINUTES); the Cashfree payment link outlives it slightly. */
export const UNPAID_CANCEL_MINUTES = 15;
export const DEFAULT_SELLER_ACCEPT_MINUTES = 30;

export const APP_DEFAULT: AppSettings = {
  customer: { ios: { minVersion: "", storeUrl: "" }, android: { minVersion: "", storeUrl: "" } },
  seller: { ios: { minVersion: "", storeUrl: "" }, android: { minVersion: "", storeUrl: "" } },
  maintenance: { on: false, message: "" },
};

export const BUSINESS_DEFAULT: BusinessSettings = {
  legalName: "NEIKart",
  tradeName: "",
  gstin: "",
  address: CONTACT.address,
  supportPhone: CONTACT.phone,
  supportEmail: CONTACT.email,
  grievanceOfficer: "To be appointed",
  grievanceEmail: "",
  grievancePhone: "",
  reportProblemEmails: [],
};

export const ORDERS_DEFAULT: OrderSettings = {
  sellerAcceptMinutes: DEFAULT_SELLER_ACCEPT_MINUTES,
  lateDeliveryOffer: "",
};

/**
 * Payment fee (docs/adr/017-payment-fee.md): from 25 Dec 2026 the shop pays 2% + GST on online orders unless the owner
 * changes it in Settings → Money.
 */
export const MONEY_DEFAULT: Pick<MoneySettings, "gatewayFeePolicy" | "paymentFeeBps"> = {
  gatewayFeePolicy: "seller",
  paymentFeeBps: PAYMENT_FEE_DEFAULT_BPS,
};

/**
 * The payment fee setting checkout snapshots on each seller order. A money row saved before the fee was applied
 * (it has no paymentFeeBps) held an unused choice, so it falls back to the default.
 */
export async function readPaymentFeeSetting(db: Exec): Promise<PaymentFeeSnapshot> {
  const r = await db.execute<{
    value: { gatewayFeePolicy?: unknown; paymentFeeBps?: unknown } | null;
  }>(sql`select value from settings where key = ${MONEY_KEY}`);
  const v = r.rows[0]?.value;
  const bps = Number(v?.paymentFeeBps);
  if (
    !v ||
    v.paymentFeeBps === undefined ||
    !Number.isInteger(bps) ||
    bps < 0 ||
    bps > PAYMENT_FEE_MAX_BPS
  )
    return { policy: MONEY_DEFAULT.gatewayFeePolicy, bps: MONEY_DEFAULT.paymentFeeBps };
  return { policy: v.gatewayFeePolicy === "platform" ? "platform" : "seller", bps };
}

/** SQL: minutes a shop has to accept a normal order (settings.orders.sellerAcceptMinutes, default 30). */
export const sellerAcceptMinutesSql = sql`coalesce((select least(greatest((value->>'sellerAcceptMinutes')::int, 10), 240) from settings where key = ${ORDERS_KEY}), ${DEFAULT_SELLER_ACCEPT_MINUTES})`;

export async function readSetting<T extends object>(
  db: Exec,
  key: string,
  fallback: T,
): Promise<T> {
  const r = await db.execute<{ value: Partial<T> | null }>(
    sql`select value from settings where key = ${key}`,
  );
  const v = r.rows[0]?.value;
  return v && typeof v === "object" ? { ...fallback, ...v } : fallback;
}

/** App settings with every nested part present, whatever an older saved row holds. */
export async function readAppSettings(db: Exec): Promise<AppSettings> {
  const r = await db.execute<{ value: Partial<AppSettings> | null }>(
    sql`select value from settings where key = ${APP_KEY}`,
  );
  const v = r.rows[0]?.value ?? {};
  const plat = (a: "customer" | "seller", p: "ios" | "android") => ({
    ...APP_DEFAULT[a][p],
    ...(v[a]?.[p] ?? {}),
  });
  return {
    customer: { ios: plat("customer", "ios"), android: plat("customer", "android") },
    seller: { ios: plat("seller", "ios"), android: plat("seller", "android") },
    maintenance: { ...APP_DEFAULT.maintenance, ...(v.maintenance ?? {}) },
  };
}

type FlagDb = {
  key: string;
  description: string | null;
  enabled: boolean;
  roles: string[];
  localities: string[];
  platforms: string[];
  min_app_version: string | null;
  percentage: number | null;
  updated_at: Date;
  updated_by: string | null;
};

export async function readFlags(
  db: Exec,
): Promise<(FlagRule & { description: string; updatedAt: Date; updatedBy: string | null })[]> {
  const r = await db.execute<FlagDb>(sql`
    select f.key, f.description, f.enabled, f.roles, f.localities, f.platforms, f.min_app_version, f.percentage, f.updated_at, u.name as updated_by
    from feature_flags f left join users u on u.id = f.updated_by order by f.key`);
  return r.rows.map((f) => ({
    key: f.key,
    description: f.description ?? "",
    enabled: f.enabled,
    roles: f.roles ?? [],
    localities: f.localities ?? [],
    platforms: f.platforms ?? [],
    minAppVersion: f.min_app_version,
    percentage: f.percentage,
    updatedAt: f.updated_at,
    updatedBy: f.updated_by,
  }));
}

let cache: { at: number; flags: FlagRule[]; app: AppSettings } | null = null;

export function clearPlatformConfigCache() {
  cache = null;
}

async function cached(db: Exec) {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  const [flags, app] = await Promise.all([readFlags(db), readAppSettings(db)]);
  cache = { at: Date.now(), flags, app };
  return cache;
}

/** Is a flag on for this person? For API code: `if (await flagOn(db, "whatsapp_updates", { id: user.id, roles: user.role }))`. */
export async function flagOn(db: Exec, key: string, who: FlagSubject = {}): Promise<boolean> {
  const { flags } = await cached(db);
  const f = flags.find((x) => x.key === key);
  return f ? (evaluateFlags([f], who)[key] ?? false) : false;
}

/** What the website and the apps read at start-up (platform.config). */
export async function platformConfigFor(
  db: Exec,
  input: { app: string; platform: "web" | "ios" | "android"; version?: string },
  who: FlagSubject,
) {
  const { flags, app } = await cached(db);
  const appKey = input.app === "seller" ? "seller" : input.app === "customer" ? "customer" : null;
  const plat = appKey && input.platform !== "web" ? app[appKey][input.platform] : null;
  const minVersion = plat?.minVersion || null;
  return {
    update: {
      required: mustUpdate(input.version ?? null, minVersion),
      minVersion,
      storeUrl: plat?.storeUrl || null,
    },
    maintenance: {
      on: app.maintenance.on,
      message: app.maintenance.on ? app.maintenance.message : "",
    },
    flags: evaluateFlags(flags, who),
  };
}

/**
 * Who receives "Report a problem" and new-ticket emails: the list saved in Settings → Business & support
 * (settings.platform.reportProblemEmails), else SUPPORT_EMAIL from the environment.
 */
export async function reportProblemRecipients(
  db: Exec,
  fallback: string | null | undefined,
): Promise<string[]> {
  try {
    const r = await db.execute<{ emails: unknown }>(
      sql`select value->'reportProblemEmails' as emails from settings where key = 'platform'`,
    );
    const saved = r.rows[0]?.emails;
    const list = Array.isArray(saved)
      ? saved.filter(
          (e): e is string => typeof e === "string" && /^[^\s@<>,;]+@[^\s@<>,;]+$/.test(e),
        )
      : [];
    if (list.length) return list;
  } catch (e) {
    console.warn(
      "[platform-config] report-a-problem recipients unavailable:",
      e instanceof Error ? e.message : e,
    );
  }
  return fallback ? [fallback] : [];
}
