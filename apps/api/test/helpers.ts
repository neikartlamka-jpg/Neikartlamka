import { randomInt, randomUUID } from "node:crypto";
import { expect } from "vitest";
import { devOtpOutbox } from "@toumun/auth/server";
import { app } from "../src/app";
import { db } from "../src/db";
import { sendQueuedNotifications } from "../src/lib/notify";
import { grantStepUpForTests, type StepUpPurpose } from "../src/lib/step-up";
import { assertTestDatabase } from "./setup/test-db";

// Second guard (the first is in vitest.config.ts): never touch a database that is not a test database.
assertTestDatabase(process.env.DATABASE_URL);

export const ORIGIN = "http://localhost:3000";

/** Plain SQL against the test database, for fixtures and for checking what the API wrote. */
export async function q<T extends Record<string, unknown> = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await db.$client.query(text, params);
  return r.rows as T[];
}

export interface RpcResult<T = unknown> {
  status: number;
  /** Output on success, the oRPC error object (`code`, `message`, `data`) on failure. */
  body: T;
  code: string | null;
  message: string | null;
}

/** Calls a procedure in-process the way the websites do: POST /rpc/<module>/<procedure> {"json": input}. */
export async function rpc<T = unknown>(path: string, input: unknown = {}, token?: string | null, rawBody?: string): Promise<RpcResult<T>> {
  const res = await app.request(`/rpc/${path.split(".").join("/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: rawBody ?? JSON.stringify({ json: input }),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  const body = (parsed && typeof parsed === "object" && "json" in parsed ? parsed.json : parsed) as T;
  const err = (res.ok ? null : body) as { code?: string; message?: string } | null;
  return { status: res.status, body, code: err?.code ?? null, message: err?.message ?? null };
}

/** Expects success and returns the output. */
export async function ok<T = unknown>(path: string, input: unknown = {}, token?: string | null): Promise<T> {
  const r = await rpc<T>(path, input, token);
  if (r.status !== 200) throw new Error(`${path} failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
}

export function expectError(r: RpcResult, code: "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "BAD_REQUEST" | "CONFLICT" | "TOO_MANY_REQUESTS") {
  const status = { UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, BAD_REQUEST: 400, CONFLICT: 409, TOO_MANY_REQUESTS: 429 }[code];
  expect({ status: r.status, code: r.code }, JSON.stringify(r.body)).toEqual({ status, code });
}

const tokens = new Map<string, string>();
let ipSeq = 0;

/**
 * Phone OTP sign-in through the real Better Auth routes. Returns the bearer token.
 *
 * Test-only shortcut: the session is marked as having passed the admin second step (sessions.mfa_at), so a test
 * that gives this person a staff role acts as a staff member who already signed in with their authenticator.
 * The real admin sign-in (password + authenticator code, apps/api/src/modules/admin/mfa.ts) is tested in
 * admin-mfa.test.ts; use `signInWithoutMfa` there.
 */
export async function signIn(phone: string): Promise<string> {
  const token = await signInWithoutMfa(phone);
  await q(`update sessions set mfa_at = coalesce(mfa_at, now()) where token = $1`, [token]);
  return token;
}

/** Phone OTP sign-in without the test-only admin second-step mark. */
export async function signInWithoutMfa(phone: string): Promise<string> {
  const cached = tokens.get(phone);
  if (cached) return cached;
  // send-otp is limited to 3 a minute per client address, so every test sign-in comes from its own address.
  const ip = `10.${randomInt(1, 250)}.${randomInt(1, 250)}.${(ipSeq++ % 250) + 1}`;
  const headers = { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": ip };
  const sent = await app.request("/api/auth/phone-number/send-otp", { method: "POST", headers, body: JSON.stringify({ phoneNumber: phone }) });
  if (sent.status !== 200) throw new Error(`send-otp ${phone}: ${sent.status} ${await sent.text()}`);
  const code = devOtpOutbox.get(phone)?.code;
  if (!code) throw new Error(`No OTP captured for ${phone}`);
  const verified = await app.request("/api/auth/phone-number/verify", { method: "POST", headers, body: JSON.stringify({ phoneNumber: phone, code, acceptTerms: true }) });
  const json = (await verified.json()) as { token?: string };
  if (verified.status !== 200 || !json.token) throw new Error(`verify ${phone}: ${verified.status} ${JSON.stringify(json)}`);
  tokens.set(phone, json.token);
  return json.token;
}

export const newPhone = () => `+917${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
export const idemKey = () => `test-${randomUUID()}`;

export interface Customer {
  phone: string;
  token: string;
  userId: string;
  addressId: string;
}

let newLamkaId: string | null = null;
export async function localityId(name = "New Lamka"): Promise<string> {
  if (name === "New Lamka" && newLamkaId) return newLamkaId;
  const all = await ok<{ id: string; name: string }[]>("location.localities");
  const id = all.find((l) => l.name === name)?.id;
  if (!id) throw new Error(`Locality ${name} is not seeded`);
  if (name === "New Lamka") newLamkaId = id;
  return id;
}

/** A brand-new customer (signed up by phone OTP) with one serviceable address in New Lamka. */
export async function newCustomer(): Promise<Customer> {
  const phone = newPhone();
  const token = await signIn(phone);
  const me = await ok<{ id: string }>("account.me", {}, token);
  const address = await ok<{ id: string }>("account.addAddress", { name: "Test Customer", phone, line1: "House 1, Test Lane", landmark: "Near the church", localityId: await localityId() }, token);
  return { phone, token, userId: me.id, addressId: address.id };
}

export interface Shop {
  phone: string;
  token: string;
  sellerId: string;
  storeId: string;
  name: string;
  /** `available` is on hand less what open orders hold: other files leave open orders on the shared demo shops. */
  variants: { id: string; productId: string; title: string; pricePaise: number; mrpPaise: number; onHand: number; reserved: number; available: number }[];
}

/** A seeded shop by its owner's phone suffix (101..108), signed in as the owner. */
export async function shop(n: 101 | 102 | 103 | 104 | 105 | 106 | 107 | 108): Promise<Shop> {
  const phone = `+919800000${n}`;
  const [s] = await q<{ seller_id: string; store_id: string; name: string }>(
    `select se.id as seller_id, st.id as store_id, st.name from users u join sellers se on se.owner_user_id = u.id join stores st on st.seller_id = se.id where u.phone_number = $1`,
    [phone],
  );
  if (!s) throw new Error(`No seeded shop for ${phone}`);
  const variants = await q<{ id: string; product_id: string; title: string; price_paise: string; mrp_paise: string; on_hand: number; reserved: number }>(
    `select v.id, p.id as product_id, p.title, v.price_paise, v.mrp_paise, i.on_hand, i.reserved from product_variants v join products p on p.id = v.product_id
     join inventory i on i.variant_id = v.id where p.store_id = $1 and p.status = 'active' and v.is_active order by v.price_paise, v.sku`,
    [s.store_id],
  );
  return {
    phone,
    token: await signIn(phone),
    sellerId: s.seller_id,
    storeId: s.store_id,
    name: s.name,
    variants: variants.map((v) => ({ id: v.id, productId: v.product_id, title: v.title, pricePaise: Number(v.price_paise), mrpPaise: Number(v.mrp_paise), onHand: v.on_hand, reserved: v.reserved, available: v.on_hand - v.reserved })),
  };
}

export const RIDER_PHONE = "+919800000200";

export async function stock(variantId: string): Promise<{ onHand: number; reserved: number }> {
  const [r] = await q<{ on_hand: number; reserved: number }>(`select on_hand, reserved from inventory where variant_id = $1`, [variantId]);
  return { onHand: r!.on_hand, reserved: r!.reserved };
}

export interface Placed {
  orderId: string;
  orderNo: string;
  totalPaise: number;
  payment: { provider: string; providerOrderId: string; amountPaise: number } | null;
  /** Seller order ids in sub-order order. */
  sellerOrderIds: string[];
}

export async function place(c: Customer, lines: { variantId: string; qty: number }[], paymentMethod: "cod" | "online", extra: Record<string, unknown> = {}): Promise<Placed> {
  const out = await ok<Omit<Placed, "sellerOrderIds">>("checkout.place", { lines, paymentMethod, addressId: c.addressId, idempotencyKey: idemKey(), ...extra }, c.token);
  const sos = await q<{ id: string }>(`select id from seller_orders where order_id = $1 order by sub_order_no`, [out.orderId]);
  return { ...out, sellerOrderIds: sos.map((s) => s.id) };
}

export async function sellerOrderStatus(id: string): Promise<string> {
  const [r] = await q<{ status: string }>(`select status from seller_orders where id = $1`, [id]);
  return r!.status;
}

export interface Journal {
  id: string;
  kind: string;
  refId: string;
  debit: number;
  credit: number;
  lines: { account: string; debit: number; credit: number }[];
}

/** Journal entries that reference the given seller orders, with their lines. */
export async function journals(sellerOrderIds: string[]): Promise<Journal[]> {
  const rows = await q<{ id: string; kind: string; ref_id: string; account: string; debit_paise: string; credit_paise: string }>(
    `select e.id, e.kind, e.ref_id, a.code as account, l.debit_paise, l.credit_paise
     from journal_entries e join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
     where e.ref_type = 'seller_order' and e.ref_id = any($1::uuid[]) order by e.created_at, e.id`,
    [sellerOrderIds],
  );
  const byId = new Map<string, Journal>();
  for (const r of rows) {
    const j = byId.get(r.id) ?? { id: r.id, kind: r.kind, refId: r.ref_id, debit: 0, credit: 0, lines: [] };
    j.debit += Number(r.debit_paise);
    j.credit += Number(r.credit_paise);
    j.lines.push({ account: r.account, debit: Number(r.debit_paise), credit: Number(r.credit_paise) });
    byId.set(r.id, j);
  }
  return [...byId.values()];
}

/**
 * Whole-database money and stock invariants. Called at the end of every file that moves orders:
 *  - every journal entry balances and every account balance equals the sum of its lines;
 *  - reserved stock is never negative, never above stock on hand, and equals the units held by orders not yet packed.
 */
export async function expectBooksAndStockConsistent() {
  const unbalanced = await q(
    `select e.id, e.idempotency_key from journal_entries e join ledger_lines l on l.entry_id = e.id group by e.id having sum(l.debit_paise) <> sum(l.credit_paise)`,
  );
  expect(unbalanced, "unbalanced journal entries").toEqual([]);
  const drift = await q(
    `select a.code, a.balance_paise, x.expected from ledger_accounts a join lateral (
       select coalesce(sum(case when a.type in ('asset','expense') then l.debit_paise - l.credit_paise else l.credit_paise - l.debit_paise end), 0) as expected
       from ledger_lines l where l.account_id = a.id) x on true
     where a.balance_paise <> x.expected`,
  );
  expect(drift, "ledger account balances that differ from their lines").toEqual([]);
  const badStock = await q(`select variant_id, on_hand, reserved from inventory where reserved < 0 or reserved > on_hand or on_hand < 0`);
  expect(badStock, "inventory rows with impossible numbers").toEqual([]);
  const mismatch = await q(
    `select i.variant_id, i.reserved, coalesce(h.held, 0) as held from inventory i left join (
       select oi.variant_id, sum(oi.qty)::int as held from order_items oi join seller_orders so on so.id = oi.seller_order_id
       where so.status in ('payment_pending','confirmed','accepted') group by oi.variant_id) h on h.variant_id = i.variant_id
     where i.reserved <> coalesce(h.held, 0)`,
  );
  expect(mismatch, "reserved stock that does not match open orders").toEqual([]);
}

/**
 * Runs the notification worker until nothing due is left in the queue. One worker run sends the oldest 1,000 due
 * messages (it runs every minute in production); earlier files leave hundreds queued, so a single run may not reach
 * the messages a test just queued. Messages not yet due (send_after in the future) stay queued, as with one run.
 */
export async function drainQueuedNotifications(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    await sendQueuedNotifications(db);
    const [due] = await q<{ n: number }>(
      `select count(*)::int as n from notifications where status = 'queued' and channel in ('email', 'push', 'whatsapp', 'sms')
         and (send_after is null or send_after <= now())`,
    );
    if (due!.n === 0) return;
  }
  throw new Error("The notification queue did not drain");
}

/**
 * As if the person behind `token` had just confirmed `purpose` with a step-up code (good for 5 minutes, like the real
 * thing). For tests whose subject isn't the step-up itself, e.g. a shop owner inviting staff.
 */
export async function stepUpDone(token: string, purpose: StepUpPurpose = "staff"): Promise<void> {
  const [s] = await q<{ user_id: string }>(`select user_id from sessions where token = $1`, [token]);
  if (!s) throw new Error("stepUpDone: no session for this token");
  await grantStepUpForTests(s.user_id, purpose);
}
