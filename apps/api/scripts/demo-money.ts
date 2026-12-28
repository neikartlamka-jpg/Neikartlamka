/**
 * Development only: realistic demo data for the admin Money pages (phase2plan.md 4.8). Safe to run again: every
 * order is keyed (checkout idempotency key `demo-money-<key>`), holds, adjustments and the COD hand-in are found by
 * their reason text, and recorded Cashfree webhooks use `demo:` event ids. Everything goes through the real code
 * paths (checkout, order transitions, payout run, holds, approvals, COD hand-in, reconciliation), so the ledger
 * stays balanced. Uses existing seeded customers, shops, the seeded rider and staff; it never creates accounts.
 *
 *   pnpm --filter @toumun/api money:demo
 *
 * Adds: 14 delivered orders across 8 shops (4 already paid in a completed test-mode payout run, 7 past their return
 * window and due in the next run, 3 still inside it), a seller hold and a released order hold, a posted credit
 * adjustment and a debit adjustment waiting for a second approver, cash collected by the rider over several days
 * with one hand-in ₹20 short, and recorded Cashfree payloads that the reconciliation job flags.
 */
import { randomUUID } from "node:crypto";
import { call } from "@orpc/server";
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { env } from "../src/env";
import { decideApproval } from "../src/lib/approvals";
import { runReconciliation } from "../src/lib/reconcile";
import type { AdminActor } from "../src/modules/admin/audit";
import {
  approveRun,
  createHold,
  createRun,
  recordCodDeposit,
  releaseHold,
  requestAdjustment,
  sendRun,
} from "../src/modules/admin/money-service";
import { journalForOrder, transitionSellerOrder } from "../src/modules/orders/service";
// Importing the router registers the approval kinds (payout_run, ledger_adjustment) and the procedures used below.
import { router } from "../src/router";

if (env.NODE_ENV === "production") {
  console.error("money:demo is for development only.");
  process.exit(1);
}

type Row = Record<string, unknown>;
const rows = async <T extends Row>(q: ReturnType<typeof sql>): Promise<T[]> => (await db.execute<T>(q)).rows;
const one = async <T extends Row>(q: ReturnType<typeof sql>): Promise<T | undefined> => (await rows<T>(q))[0];
const log: string[] = [];
const added = { orders: 0, runs: 0, holds: 0, adjustments: 0, deposits: 0, webhooks: 0 };

// Actors ---------------------------------------------------------------------------------------------------------------

const ownerRow = await one<{ id: string; role: string }>(sql`
  select id, role from users where ',' || role || ',' like '%,superadmin,%' order by (email = 'neikart@gmail.com') desc, created_at limit 1`);
const financeRow = await one<{ id: string; role: string }>(sql`
  select id, role from users where email = 'finance@demo.neikart.test' and ',' || role || ',' like '%,finance,%'`);
const riderRow = await one<{ id: string }>(sql`select id from users where phone_number = '+919800000200'`);
if (!ownerRow || !riderRow) {
  console.error("money:demo needs the seeded owner and rider (run pnpm db:seed first).");
  process.exit(1);
}
const actor = (r: { id: string; role: string }): AdminActor => ({ user: { id: r.id }, adminRole: r.role, ip: null, requestId: randomUUID() });
const owner = actor(ownerRow);
// Finance asks, the owner approves (a second person). Without the demo finance account the owner asks and nobody
// else can approve, so adjustments are left waiting.
const finance = financeRow ? actor(financeRow) : owner;

// Customers ------------------------------------------------------------------------------------------------------------

const customers = await rows<{ id: string; address_id: string }>(sql`
  select u.id, (select a.id from addresses a where a.user_id = u.id order by a.created_at limit 1) as address_id
  from users u where u.role = 'customer' and not u.banned and not u.cod_blocked and not u.is_test_user and exists (select 1 from addresses a where a.user_id = u.id)
  order by u.created_at limit 4`);
if (!customers.length) {
  console.error("money:demo needs a seeded customer with an address.");
  process.exit(1);
}

function customerContext(userId: string) {
  const user = { id: userId, banned: false } as never;
  return {
    db,
    requestId: randomUUID(),
    ip: "127.0.0.1",
    headers: new Headers(),
    session: { user, session: { userId } } as never,
  };
}

// Orders ---------------------------------------------------------------------------------------------------------------

interface Plan {
  key: string;
  shop: string;
  pay: "online" | "cod";
  daysAgo: number;
  qty?: number;
}

const SHOPS: Record<string, string> = {
  kap: "+919800000106",
  thangboi: "+919800000103",
  suanmung: "+919800000108",
  zuali: "+919800000102",
  lamka: "+919800000107",
  vung: "+919800000104",
  lalmuanpuii: "+919800000101",
  nianghoih: "+919800000105",
};

/** Delivered 20+ days ago: paid in the completed demo run. */
const PAID: Plan[] = [
  { key: "p1", shop: "kap", pay: "online", daysAgo: 24 },
  { key: "p2", shop: "thangboi", pay: "online", daysAgo: 22 },
  { key: "p3", shop: "suanmung", pay: "cod", daysAgo: 21, qty: 2 },
  { key: "p4", shop: "zuali", pay: "online", daysAgo: 20 },
];
/** Past the return window: due in the next run (one shop held, one order held then released). */
const DUE: Plan[] = [
  { key: "d1", shop: "kap", pay: "online", daysAgo: 12 },
  { key: "d2", shop: "kap", pay: "cod", daysAgo: 10 },
  { key: "d3", shop: "thangboi", pay: "online", daysAgo: 11 },
  { key: "d4", shop: "lamka", pay: "cod", daysAgo: 9, qty: 3 },
  { key: "d5", shop: "zuali", pay: "online", daysAgo: 10 },
  { key: "d6", shop: "vung", pay: "online", daysAgo: 9 },
  { key: "d7", shop: "lalmuanpuii", pay: "cod", daysAgo: 9, qty: 2 },
];
/** Delivered in the last few days: still inside the return window. Cash still with the rider. */
const IN_WINDOW: Plan[] = [
  { key: "w1", shop: "kap", pay: "cod", daysAgo: 3 },
  { key: "w2", shop: "thangboi", pay: "cod", daysAgo: 2 },
  { key: "w3", shop: "nianghoih", pay: "cod", daysAgo: 1 },
];

async function shopOf(phone: string) {
  return one<{ seller_id: string; store_id: string; name: string }>(sql`
    select se.id as seller_id, st.id as store_id, st.name from users u join sellers se on se.owner_user_id = u.id
    join stores st on st.seller_id = se.id and st.deleted_at is null where u.phone_number = ${phone} limit 1`);
}

/** The dearest active variant with enough free stock (so one order clears the minimum payout). */
async function variantFor(storeId: string, qty: number, cod: boolean) {
  return one<{ id: string }>(sql`
    select v.id from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
    where p.store_id = ${storeId} and p.status = 'active' and p.deleted_at is null and v.is_active
      and i.on_hand - i.reserved >= ${qty + 1}
      -- Cash on delivery has a cap (₹3,000 by default): keep COD orders well under it.
      and (${!cod} or v.price_paise * ${qty} <= 250000)
    order by v.price_paise desc, v.sku limit 1`);
}

const ADMIN_PATH = ["accepted", "packed", "ready_for_pickup", "out_for_delivery", "delivered"] as const;

/** Places (or finds) one demo order and takes it to delivered, then dates it `daysAgo`. Returns the seller order. */
async function deliveredOrder(p: Plan, i: number): Promise<{ sellerOrderId: string; sellerId: string } | null> {
  const idem = `demo-money-${p.key}-order`;
  let found = await one<{ order_id: string; so_id: string; seller_id: string; status: string; user_id: string }>(sql`
    select o.id as order_id, so.id as so_id, so.seller_id, so.status, o.user_id from orders o join seller_orders so on so.order_id = o.id
    where o.idempotency_key = ${idem} limit 1`);
  if (!found) {
    const shop = await shopOf(SHOPS[p.shop]!);
    if (!shop) {
      log.push(`skipped ${p.key}: shop ${p.shop} not seeded`);
      return null;
    }
    const v = await variantFor(shop.store_id, p.qty ?? 1, p.pay === "cod");
    if (!v) {
      log.push(`skipped ${p.key}: ${shop.name} has nothing in stock`);
      return null;
    }
    const c = customers[i % customers.length]!;
    const ctx = customerContext(c.id);
    const placed = await call(
      router.checkout.place,
      { lines: [{ variantId: v.id, qty: p.qty ?? 1 }], paymentMethod: p.pay, addressId: c.address_id, idempotencyKey: idem },
      { context: ctx },
    );
    if (p.pay === "online") await call(router.checkout.simulatePayment, { orderId: placed.orderId, outcome: "success" }, { context: customerContext(c.id) });
    found = await one(sql`
      select o.id as order_id, so.id as so_id, so.seller_id, so.status, o.user_id from orders o join seller_orders so on so.order_id = o.id
      where o.id = ${placed.orderId} limit 1`);
    added.orders++;
  }
  const f = found!;
  if (f.status !== "delivered") {
    await db.transaction(async (tx) => {
      for (const to of ADMIN_PATH.slice(ADMIN_PATH.indexOf(f.status as (typeof ADMIN_PATH)[number]) + 1)) {
        await transitionSellerOrder(tx, { sellerOrderId: f.so_id, to, actor: "admin", actorId: owner.user.id, note: null });
      }
      await tx.execute(sql`update shipments set delivered_at = now(), updated_at = now() where seller_order_id = ${f.so_id} and kind = 'forward'`);
      await tx.execute(sql`
        update products pr set sold_count = pr.sold_count + oi.qty from order_items oi where oi.seller_order_id = ${f.so_id} and pr.id = oi.product_id`);
      if (p.pay === "cod") {
        await tx.execute(sql`
          insert into cod_collections (seller_order_id, rider_user_id, amount_paise)
          select id, ${riderRow!.id}, cod_amount_paise from seller_orders where id = ${f.so_id}
          on conflict (seller_order_id) do nothing`);
        await journalForOrder(tx, f.order_id, "cod_collect", f.so_id);
        await tx.execute(sql`update orders set payment_status = 'cod_collected', updated_at = now() where id = ${f.order_id}`);
      }
      // Dates: placed the day before delivery; the return window is 7 days from delivery.
      const at = sql`now() - make_interval(days => ${p.daysAgo})`;
      await tx.execute(sql`update seller_orders set delivered_at = ${at}, return_by = ${at} + interval '7 days', created_at = ${at} - interval '1 day' where id = ${f.so_id}`);
      await tx.execute(sql`update orders set created_at = ${at} - interval '1 day' where id = ${f.order_id}`);
      await tx.execute(sql`update payments set created_at = ${at} - interval '1 day', captured_at = case when captured_at is null then null else ${at} - interval '1 day' end where order_id = ${f.order_id}`);
      await tx.execute(sql`update shipments set delivered_at = ${at} where seller_order_id = ${f.so_id} and kind = 'forward'`);
      await tx.execute(sql`update cod_collections set collected_at = ${at} where seller_order_id = ${f.so_id}`);
    });
  }
  return { sellerOrderId: f.so_id, sellerId: f.seller_id };
}

const placed = new Map<string, { sellerOrderId: string; sellerId: string }>();
let n = 0;
async function deliverAll(list: Plan[]) {
  for (const p of list) {
    try {
      const r = await deliveredOrder(p, n++);
      if (r) placed.set(p.key, r);
    } catch (e) {
      log.push(`skipped ${p.key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

// 1. Orders already paid out, and the completed test-mode run -----------------------------------------------------------

const RUN_NOTE = "Weekly payout (demo data, test mode)";
await deliverAll(PAID);
const demoRun = await one<{ id: string; status: string }>(sql`select id, status from payout_runs where note = ${RUN_NOTE} limit 1`);
if (!demoRun) {
  const open = await one<{ run_no: string }>(sql`select run_no from payout_runs where status in ('draft','pending_approval','approved','processing') limit 1`);
  if (open) log.push(`skipped the demo payout run: run ${open.run_no} is still open`);
  else {
    const run = await createRun(db, finance, { provider: "simulator", note: RUN_NOTE });
    if (run) {
      const res = await approveRun(db, finance, run.id, "Weekly payout for delivered orders past their return window");
      if (res.status === "pending_approval" && finance !== owner)
        await decideApproval(db, { id: res.approvalId!, decision: "approve", note: "Checked the list against the ledger", actor: owner });
      const status = (await one<{ status: string }>(sql`select status from payout_runs where id = ${run.id}`))!.status;
      if (status === "approved") await sendRun(db, finance, run.id);
      added.runs++;
    }
  }
}

// 2. Orders due in the next run, and the ones still in their return window -----------------------------------------------

await deliverAll(DUE);
await deliverAll(IN_WINDOW);

// 3. Holds ---------------------------------------------------------------------------------------------------------------

const SELLER_HOLD = "Customers reported counterfeit items; checking invoices with the shop before paying out";
const ORDER_HOLD = "Customer says the parcel arrived opened; checking the delivery photo";
const vung = placed.get("d6");
if (vung && !(await one(sql`select 1 from payout_holds where seller_id = ${vung.sellerId} and reason = ${SELLER_HOLD}`))) {
  await createHold(db, finance, { sellerId: vung.sellerId, reason: SELLER_HOLD });
  added.holds++;
}
const zuali = placed.get("d5");
if (zuali && !(await one(sql`select 1 from payout_holds where seller_order_id = ${zuali.sellerOrderId} and reason = ${ORDER_HOLD}`))) {
  const h = await createHold(db, finance, { sellerId: zuali.sellerId, sellerOrderId: zuali.sellerOrderId, reason: ORDER_HOLD });
  await releaseHold(db, finance, h, "Delivery photo shows the parcel sealed at hand-over. Released.");
  added.holds++;
}

// 4. Adjustments: one posted credit, one debit waiting for a second approver ----------------------------------------------

const CREDIT = "Packaging cost for December agreed with the shop on a call";
const DEBIT = "Charger damaged in our delivery; the shop agreed to share the cost";
const kap = placed.get("d1") ?? placed.get("p1");
if (kap && !(await one(sql`select 1 from approval_requests where kind = 'ledger_adjustment' and reason = ${CREDIT}`))) {
  const r = await requestAdjustment(db, finance, { sellerId: kap.sellerId, direction: "credit", amountPaise: 25_000, reason: CREDIT });
  if (r.status === "pending_approval" && finance !== owner)
    await decideApproval(db, { id: r.approvalId!, decision: "approve", note: "Agreed with the shop, invoice attached in the seller's notes", actor: owner });
  added.adjustments++;
}
const thangboi = placed.get("d3") ?? placed.get("p2");
if (thangboi && !(await one(sql`select 1 from approval_requests where kind = 'ledger_adjustment' and reason = ${DEBIT}`))) {
  await requestAdjustment(db, finance, { sellerId: thangboi.sellerId, direction: "debit", amountPaise: 12_000, reason: DEBIT });
  added.adjustments++;
}

// 5. COD cash: the older collections handed in ₹20 short; the last three days still with the rider -----------------------

const HAND_IN = "Evening hand-in at the Tuibuong hub";
if (!(await one(sql`select 1 from journal_entries where ref_type = 'cod_deposit' and memo like ${`%${HAND_IN}%`}`))) {
  const ids = ["p3", "d2", "d4", "d7"].map((k) => placed.get(k)?.sellerOrderId).filter((x): x is string => Boolean(x));
  const cols = ids.length
    ? await rows<{ id: string; amount_paise: string }>(sql`
        select id, amount_paise from cod_collections where rider_user_id = ${riderRow.id} and deposited_at is null
          and seller_order_id in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid)`)
    : [];
  if (cols.length) {
    const expected = cols.reduce((t, c) => t + Number(c.amount_paise), 0);
    await recordCodDeposit(db, finance, { riderId: riderRow.id, collectionIds: cols.map((c) => c.id), countedPaise: expected - 2_000, note: HAND_IN });
    added.deposits++;
  }
}

// 6. Recorded Cashfree payloads for reconciliation (no keys yet) ---------------------------------------------------------

const day = (d: number, time: string) => {
  const x = new Date(Date.now() - d * 86_400_000);
  return `${x.toISOString().slice(0, 10)}T${time}+05:30`;
};
const HOOKS: { id: string; type: string; payload: unknown }[] = [
  {
    id: "demo:PAYMENT_SUCCESS_WEBHOOK:6110000011",
    type: "PAYMENT_SUCCESS_WEBHOOK",
    payload: {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      event_time: day(3, "18:42:10"),
      data: {
        order: { order_id: "NKDEMO_24107_ord", order_amount: 649.0, order_currency: "INR" },
        payment: { cf_payment_id: 6110000011, payment_status: "SUCCESS", payment_amount: 649.0, payment_currency: "INR", payment_group: "upi" },
      },
    },
  },
  {
    id: "demo:PAYMENT_SUCCESS_WEBHOOK:6110000021",
    type: "PAYMENT_SUCCESS_WEBHOOK",
    payload: {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      event_time: day(2, "11:05:31"),
      data: {
        order: { order_id: "NKDEMO_24131_ord", order_amount: 349.0, order_currency: "INR" },
        payment: { cf_payment_id: 6110000021, payment_status: "SUCCESS", payment_amount: 349.0, payment_currency: "INR", payment_group: "upi" },
      },
    },
  },
  {
    id: "demo:PAYMENT_SUCCESS_WEBHOOK:6110000022",
    type: "PAYMENT_SUCCESS_WEBHOOK",
    payload: {
      type: "PAYMENT_SUCCESS_WEBHOOK",
      event_time: day(2, "11:06:02"),
      data: {
        order: { order_id: "NKDEMO_24131_ord", order_amount: 349.0, order_currency: "INR" },
        payment: { cf_payment_id: 6110000022, payment_status: "SUCCESS", payment_amount: 349.0, payment_currency: "INR", payment_group: "card" },
      },
    },
  },
  {
    id: "demo:REFUND_STATUS_WEBHOOK:7700001:SUCCESS",
    type: "REFUND_STATUS_WEBHOOK",
    payload: {
      type: "REFUND_STATUS_WEBHOOK",
      event_time: day(1, "15:20:44"),
      data: {
        refund: { cf_refund_id: 7700001, refund_id: "rf_demo_7700001", order_id: "NKDEMO_24107_ord", refund_amount: 199.0, refund_status: "SUCCESS" },
      },
    },
  },
  {
    id: "demo:SETTLEMENT_WEBHOOK:8800001",
    type: "SETTLEMENT_WEBHOOK",
    payload: {
      type: "SETTLEMENT_WEBHOOK",
      event_time: day(1, "09:30:00"),
      data: {
        settlement: { cf_settlement_id: 8800001, payment_amount: 12450.0, service_charge: 249.0, service_tax: 44.82, amount_settled: 12106.18, settlement_utr: "N3651234567890" },
      },
    },
  },
];
for (const h of HOOKS) {
  const r = await db.execute(sql`
    insert into payment_webhook_events (provider, provider_event_id, event_type, payload, signature_ok, processed_at)
    values ('cashfree', ${h.id}, ${h.type}, ${JSON.stringify(h.payload)}::jsonb, true, now())
    on conflict (provider_event_id) do nothing returning id`);
  added.webhooks += r.rows.length;
}
const recon = await runReconciliation(db);

// Report -------------------------------------------------------------------------------------------------------------------

const unbalanced = await rows(sql`
  select e.id from journal_entries e join ledger_lines l on l.entry_id = e.id group by e.id having sum(l.debit_paise) <> sum(l.credit_paise)`);
console.info(
  `money:demo added ${added.orders} orders, ${added.runs} payout run, ${added.holds} holds, ${added.adjustments} adjustments, ` +
    `${added.deposits} COD hand-in, ${added.webhooks} recorded webhooks. Reconciliation: ${recon.found} new differences. ` +
    `Ledger ${unbalanced.length ? `UNBALANCED (${unbalanced.length} entries)` : "balanced"}.`,
);
for (const l of log) console.info(`  · ${l}`);
process.exit(unbalanced.length ? 1 : 0);
