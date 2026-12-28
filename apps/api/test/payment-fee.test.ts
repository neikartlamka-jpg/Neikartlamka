import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminOrderDetail, AdminRefundResult, MoneySettingsView, PayoutsOverview, PlatformSettingsView, RefundOptions } from "@toumun/contracts";
import { sellerPayable } from "@toumun/domain";
import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { statementPdf } from "../src/modules/seller/documents";
import { payoutLines, sellerMoney } from "../src/modules/seller/earnings";
import { expectBooksAndStockConsistent, expectError, journals, newCustomer, ok, place, q, rpc, shop, signIn, type Shop } from "./helpers";

/**
 * The payment fee (docs/adr/017-payment-fee.md): shops pay a fixed rate + 18% GST on online orders, snapshotted at
 * checkout; cash on delivery and the own store pay none; "platform" means NEIKart absorbs it.
 */

const OWNER = "+919800000300";
const SUPPORT = "+919800000301";
const FINANCE = "+919800000302";

let owner: string;
let support: string;
let finance: string;
let s: Shop;
let savedMoney: unknown;

type SoRow = {
  id: string;
  status: string;
  subtotal_paise: string;
  discount_paise: string;
  total_paise: string;
  commission_paise: string;
  gst_on_commission_paise: string;
  tcs_paise: string;
  tds_paise: string;
  payment_fee_policy: string;
  payment_fee_bps: number;
  payment_fee_paise: string;
  gst_on_payment_fee_paise: string;
  payable_paise: string;
};
const so = async (id: string) => (await q<SoRow>(`select * from seller_orders where id = $1`, [id]))[0]!;
const num = (x: string | number) => Number(x);

/** Sets the fee straight in the settings row (as a save would), so each test starts from a known setting. */
async function setFee(policy: "seller" | "platform", bps: number) {
  await q(
    `insert into settings (key, value) values ('money', $1::jsonb) on conflict (key) do update set value = settings.value || excluded.value`,
    [JSON.stringify({ gatewayFeePolicy: policy, paymentFeeBps: bps })],
  );
}

/** A cheap variant of the shop with plenty of stock. */
async function variant() {
  const v = [...s.variants].sort((a, b) => a.pricePaise - b.pricePaise)[0]!;
  await q(`update inventory set on_hand = on_hand + 20 where variant_id = $1 and on_hand - reserved < 10`, [v.id]);
  return v;
}

async function paidOnline(qty = 1) {
  const c = await newCustomer();
  const o = await place(c, [{ variantId: (await variant()).id, qty }], "online");
  await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  return { c, o, id: o.sellerOrderIds[0]! };
}

/** Marks an order delivered (stock leaves the shelf) and past or inside its return window. */
async function delivered(id: string, inWindow = false) {
  await q(
    `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
       from order_items oi where oi.seller_order_id = $1 and i.variant_id = oi.variant_id`,
    [id],
  );
  await q(
    `update seller_orders set status = 'delivered', delivered_at = now() - interval '9 days',
       return_by = now() ${inWindow ? "+" : "-"} interval '2 days' where id = $1`,
    [id],
  );
}

/** Net credits on the payment fee accounts (fee, GST on it) and the shop's payable, over every entry of a seller order. */
async function booked(id: string, sellerId: string) {
  const rows = await q<{ code: string; net: string }>(
    `select a.code, sum(l.credit_paise - l.debit_paise) as net
     from journal_entries e join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
     left join refunds rf on e.ref_type = 'refund' and rf.id = e.ref_id
     where (e.ref_type = 'seller_order' and e.ref_id = $1) or rf.seller_order_id = $1
     group by a.code`,
    [id],
  );
  const get = (code: string) => num(rows.find((r) => r.code === code)?.net ?? 0);
  return {
    fee: get("payment_fee_revenue"),
    feeGst: get("payment_fee_gst"),
    commission: get("commission_revenue"),
    payable: get(`seller_payable:${sellerId}`),
  };
}

beforeAll(async () => {
  [owner, support, finance] = await Promise.all([signIn(OWNER), signIn(SUPPORT), signIn(FINANCE)]);
  s = await shop(103);
  savedMoney = (await q<{ value: unknown }>(`select value from settings where key = 'money'`))[0]?.value ?? null;
  await q(`update approval_requests set status = 'cancelled' where kind = 'payment_fee_change' and status = 'pending'`);
});

afterAll(async () => {
  await q(`update approval_requests set status = 'cancelled' where kind = 'payment_fee_change' and status = 'pending'`);
  if (savedMoney === null) await q(`delete from settings where key = 'money'`);
  else await q(`update settings set value = $1::jsonb where key = 'money'`, [JSON.stringify(savedMoney)]);
  await expectBooksAndStockConsistent();
});

describe("payment fee on online orders (shop pays)", () => {
  it("defaults to the shop paying 2% + GST: a fresh database has no saved money row", async () => {
    await q(`delete from settings where key = 'money'`);
    const view = await ok<PlatformSettingsView>("admin.platform.get", {}, owner);
    expect(view.money).toMatchObject({ gatewayFeePolicy: "seller", paymentFeeBps: 200, paymentFeePending: null });
  });

  it("an online order snapshots the rate, takes fee + GST from the payable, and books it as its own revenue", async () => {
    await setFee("seller", 200);
    const { o, id } = await paidOnline(2);
    const r = await so(id);
    const base = num(r.subtotal_paise) - num(r.discount_paise);
    expect(r.payment_fee_policy).toBe("seller");
    expect(r.payment_fee_bps).toBe(200);
    expect(num(r.payment_fee_paise)).toBe(Math.round((base * 200) / 10_000));
    expect(num(r.gst_on_payment_fee_paise)).toBe(Math.round((num(r.payment_fee_paise) * 1800) / 10_000));
    // Fee and commission come off the same sale value, independently; every paisa of the sale is accounted for.
    expect(
      num(r.payable_paise) + num(r.commission_paise) + num(r.gst_on_commission_paise) + num(r.payment_fee_paise) +
        num(r.gst_on_payment_fee_paise) + num(r.tcs_paise) + num(r.tds_paise),
    ).toBe(base);

    // Balanced capture entry with the fee on its own lines.
    const [j] = await journals([id]);
    expect(j!.debit).toBe(j!.credit);
    expect(j!.lines.find((l) => l.account === "payment_fee_revenue")!.credit).toBe(num(r.payment_fee_paise));
    expect(j!.lines.find((l) => l.account === "payment_fee_gst")!.credit).toBe(num(r.gst_on_payment_fee_paise));
    expect(j!.lines.find((l) => l.account === `seller_payable:${s.sellerId}`)!.credit).toBe(num(r.payable_paise));

    // The shop sees it as its own line; once delivered, what it is owed is the reduced payable.
    const before = await sellerMoney(db, s.sellerId);
    await delivered(id);
    const after = await sellerMoney(db, s.sellerId);
    expect(after.earningsPaise - before.earningsPaise).toBe(num(r.payable_paise));
    const p = await ok<PayoutsOverview>("seller.payouts", {}, s.token);
    const line = p.lines.find((l) => l.subOrderNo.startsWith(o.orderNo))!;
    expect(line.paymentFeePaise).toBe(num(r.payment_fee_paise) + num(r.gst_on_payment_fee_paise));
    expect(line.paymentFeeBps).toBe(200);
    expect(p.paymentFee).toEqual({ shopPays: true, bps: 200 });

    // Admin: order detail and the payout view agree with the order.
    const d = await ok<AdminOrderDetail>("admin.order", { id: o.orderId }, finance);
    expect(d.sellerOrders[0]).toMatchObject({
      paymentFeePaise: num(r.payment_fee_paise),
      gstOnPaymentFeePaise: num(r.gst_on_payment_fee_paise),
      paymentFeeBps: 200,
      payablePaise: num(r.payable_paise),
    });
    const up = await ok<{ orders: { sellerOrderId: string; grossPaise: number; commissionPaise: number; taxesPaise: number; paymentFeePaise: number; netPaise: number; state: string }[] }>(
      "admin.money.sellerUpcoming",
      { sellerId: s.sellerId },
      finance,
    );
    const mine = up.orders.find((x) => x.sellerOrderId === id)!;
    expect(mine.state).toBe("eligible");
    expect(mine.netPaise).toBe(num(r.payable_paise));
    expect(mine.paymentFeePaise).toBe(num(r.payment_fee_paise) + num(r.gst_on_payment_fee_paise));
    expect(mine.grossPaise).toBe(mine.netPaise + mine.commissionPaise + mine.taxesPaise + mine.paymentFeePaise);
  });

  it("cash on delivery pays no fee", async () => {
    await setFee("seller", 200);
    const o = await place(await newCustomer(), [{ variantId: (await variant()).id, qty: 1 }], "cod");
    const r = await so(o.sellerOrderIds[0]!);
    expect(num(r.payment_fee_paise)).toBe(0);
    expect(num(r.gst_on_payment_fee_paise)).toBe(0);
    expect(num(r.payable_paise) + num(r.commission_paise) + num(r.gst_on_commission_paise) + num(r.tcs_paise) + num(r.tds_paise)).toBe(
      num(r.subtotal_paise) - num(r.discount_paise),
    );
  });

  it("'NEIKart absorbs' is exactly the old behaviour", async () => {
    await setFee("platform", 200);
    const { id } = await paidOnline();
    const r = await so(id);
    expect(r.payment_fee_policy).toBe("platform");
    expect(num(r.payment_fee_paise)).toBe(0);
    const [seller] = await q<{ gstin: string | null; pan_last4: string | null; tds_exempt: boolean }>(`select gstin, pan_last4, tds_exempt from sellers where id = $1`, [s.sellerId]);
    const items = await q<{ line_total_paise: string; discount_paise: string; gst_rate_bps: number; commission_paise: string }>(
      `select line_total_paise, discount_paise, gst_rate_bps, commission_paise from order_items where seller_order_id = $1`,
      [id],
    );
    const old = sellerPayable({
      lines: items.map((i) => ({ saleValue: num(i.line_total_paise) - num(i.discount_paise), gstRateBps: i.gst_rate_bps, commission: num(i.commission_paise) })),
      seller: { gstRegistered: Boolean(seller!.gstin), hasPan: Boolean(seller!.pan_last4), tdsExempt: seller!.tds_exempt },
    });
    expect(num(r.payable_paise)).toBe(old.payable);
    const [j] = await journals([id]);
    expect(j!.lines.map((l) => l.account)).not.toContain("payment_fee_revenue");
  });

  it("changing the setting never touches an order already placed; the next order uses the new rate", async () => {
    await setFee("seller", 400);
    const first = await paidOnline();
    const was = await so(first.id);
    const view = await ok<PlatformSettingsView>("admin.platform.get", {}, owner);
    const { paymentFeePending: _p, approvalLimitsPending: _l, ...money } = view.money;
    // Lowering the rate saves straight away (and is audited). (Any rise needs a second person: next test.)
    const saved = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...money, gatewayFeePolicy: "seller", paymentFeeBps: 300 }, owner);
    expect(saved).toMatchObject({ paymentFeeBps: 300, paymentFeePending: null });
    const [audit] = await q<{ after: { paymentFeeBps: number } }>(`select after from audit_logs where action = 'settings.money' order by created_at desc limit 1`);
    expect(audit!.after.paymentFeeBps).toBe(300);
    expect(await so(first.id)).toEqual(was);
    const second = await paidOnline();
    const now = await so(second.id);
    expect(now.payment_fee_bps).toBe(300);
    expect(num(now.payment_fee_paise)).toBe(Math.round(((num(now.subtotal_paise) - num(now.discount_paise)) * 300) / 10_000));
  });

  it("any rise waits for a second person, like a commission change", async () => {
    await setFee("seller", 200);
    const view = await ok<PlatformSettingsView>("admin.platform.get", {}, owner);
    const { paymentFeePending: _p, approvalLimitsPending: _l, ...money } = view.money;
    // Even a rise of a quarter point (the old rule let up to 1 point through, so 1% → 5% took four saves).
    expectError(await rpc("admin.platform.saveMoney", { ...money, paymentFeeBps: 225 }, owner), "BAD_REQUEST");
    // It needs a reason.
    expectError(await rpc("admin.platform.saveMoney", { ...money, paymentFeeBps: 450 }, owner), "BAD_REQUEST");
    const asked = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...money, paymentFeeBps: 450, paymentFeeReason: "Cashfree raised its rates" }, owner);
    expect(asked.paymentFeeBps).toBe(200);
    expect(asked.paymentFeePending).toMatchObject({ gatewayFeePolicy: "seller", paymentFeeBps: 450, mine: true });
    // Orders placed meanwhile keep the old rate.
    expect((await so((await paidOnline()).id)).payment_fee_bps).toBe(200);
    // Another fee change can't jump the queue; other money settings still save.
    expectError(await rpc("admin.platform.saveMoney", { ...money, paymentFeeBps: 100 }, owner), "CONFLICT");
    await ok("admin.platform.saveMoney", { ...money, minPayoutPaise: money.minPayoutPaise }, owner);
    // The asker can't approve it; a second person can.
    expect((await rpc("admin.approvals.decide", { id: asked.paymentFeePending!.approvalId, decision: "approve", note: "" }, owner)).status).not.toBe(200);
    await ok("admin.approvals.decide", { id: asked.paymentFeePending!.approvalId, decision: "approve", note: "Checked the Cashfree notice" }, finance);
    const after = await ok<PlatformSettingsView>("admin.platform.get", {}, owner);
    expect(after.money).toMatchObject({ paymentFeeBps: 450, paymentFeePending: null });
    expect((await q(`select 1 from audit_logs where action = 'settings.payment_fee' and (after->>'paymentFeeBps')::int = 450`)).length).toBeGreaterThan(0);
    // Switching from "NEIKart absorbs" to the shop paying (any rate) needs approval too. Lowering is immediate.
    await setFee("platform", 200);
    const sw = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...money, gatewayFeePolicy: "seller", paymentFeeBps: 200, paymentFeeReason: "Owner's decision" }, owner);
    expect(sw.gatewayFeePolicy).toBe("platform");
    expect(sw.paymentFeePending?.gatewayFeePolicy).toBe("seller");
    await ok("admin.approvals.decide", { id: sw.paymentFeePending!.approvalId, decision: "reject", note: "Not yet" }, finance);
    await setFee("seller", 450);
    const down = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...money, gatewayFeePolicy: "seller", paymentFeeBps: 150 }, owner);
    expect(down).toMatchObject({ paymentFeeBps: 150, paymentFeePending: null });
    expectError(await rpc("admin.platform.saveMoney", { ...money, paymentFeeBps: 501 }, owner), "BAD_REQUEST");
    // Shops can't change it.
    expect((await rpc("admin.platform.saveMoney", { ...money, paymentFeeBps: 0 }, s.token)).status).not.toBe(200);
  });

  it("a refund after delivery gives back the same share of the fee as of commission", async () => {
    await setFee("seller", 200);
    const { id } = await paidOnline(2);
    const r = await so(id);
    await delivered(id, true);
    const opts = await ok<RefundOptions>("admin.orderActions.refundOptions", { sellerOrderId: id }, support);
    const amount = Math.floor(opts.paidPaise / 3);
    const ref = await ok<AdminRefundResult>("admin.orderActions.refund", { sellerOrderId: id, kind: "amount", amountPaise: amount, reason: "Price match" }, support);
    expect(ref.status).toBe("pending");
    await sendPendingRefunds(db);
    const b = await booked(id, s.sellerId);
    const f = amount / num(r.total_paise);
    expect(b.fee).toBe(num(r.payment_fee_paise) - Math.round(num(r.payment_fee_paise) * f));
    expect(b.feeGst).toBe(num(r.gst_on_payment_fee_paise) - Math.round(num(r.gst_on_payment_fee_paise) * f));
    expect(b.commission).toBe(num(r.commission_paise) - Math.round(num(r.commission_paise) * f));
    // Each refund entry balances.
    const entries = await q<{ d: string; c: string }>(
      `select sum(l.debit_paise) as d, sum(l.credit_paise) as c from refunds rf join journal_entries e on e.ref_type = 'refund' and e.ref_id = rf.id
       join ledger_lines l on l.entry_id = e.id where rf.seller_order_id = $1 group by e.id`,
      [id],
    );
    for (const e of entries) expect(e.d).toBe(e.c);
  });

  it("cancelled before delivery: the shop pays no fee and earns nothing", async () => {
    await setFee("seller", 200);
    const { id } = await paidOnline();
    expect(num((await so(id)).payment_fee_paise)).toBeGreaterThan(0);
    await ok("seller.orderAction", { id, action: "reject", reason: "Out of stock today" }, s.token);
    await sendPendingRefunds(db);
    expect(await booked(id, s.sellerId)).toEqual({ fee: 0, feeGst: 0, commission: 0, payable: 0 });
  });

  it("the statement PDF shows the payment fee as its own line", async () => {
    await setFee("seller", 200);
    const { id } = await paidOnline();
    await delivered(id);
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const lines = await payoutLines(db, s.sellerId, s.storeId, { from: today, to: today });
    expect(lines.some((l) => l.paymentFeePaise > 0)).toBe(true);
    const pdf = Buffer.from(
      statementPdf({ shopName: "Test shop", legalName: "Test shop", address: "Lamka", gstin: null, panLast4: null, from: today, to: today, balancePaise: 0, lines, currentFeeBps: 200 }),
    ).toString("latin1");
    // Several rates in one day (earlier tests) print the plain label; a single rate prints it.
    expect(pdf).toMatch(/\(Payment fee (\\\(2% of online orders\\\) |on online orders )\+ GST\) Tj/);
    // The orders table has its own column (the header wraps inside it).
    expect(pdf).toMatch(/\(Payment( fee)?\) Tj/);
    const single = Buffer.from(
      statementPdf({ shopName: "T", legalName: "T", address: "L", gstin: null, panLast4: null, from: today, to: today, balancePaise: 0, lines: lines.filter((l) => l.paymentFeeBps === 200), currentFeeBps: 200 }),
    ).toString("latin1");
    expect(single).toContain("(Payment fee \\(2% of online orders\\) + GST) Tj");
  });

  it("the own store never pays a payment fee", async () => {
    await setFee("seller", 200);
    const own = await q<{ id: string }>(
      `select v.id from product_variants v join products p on p.id = v.product_id join stores st on st.id = p.store_id
       join sellers se on se.id = st.seller_id join inventory i on i.variant_id = v.id
       where se.is_platform_owned and p.status = 'active' and v.is_active and i.on_hand - i.reserved >= 2 order by v.price_paise limit 1`,
    );
    if (!own[0]) return; // No own-store stock seeded in this database.
    const c = await newCustomer();
    const o = await place(c, [{ variantId: own[0].id, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
    const r = await so(o.sellerOrderIds[0]!);
    expect({ policy: r.payment_fee_policy, bps: r.payment_fee_bps, fee: num(r.payment_fee_paise), gst: num(r.gst_on_payment_fee_paise) }).toEqual({
      policy: "platform",
      bps: 0,
      fee: 0,
      gst: 0,
    });
  });
});
