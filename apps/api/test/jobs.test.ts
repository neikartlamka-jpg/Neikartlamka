import { afterAll, describe, expect, it } from "vitest";
import { db } from "../src/db";
import {
  cancelUnacceptedOrders,
  expireUnpaidOrders,
  reportLateDeliveries,
  sendPendingRefunds,
} from "../src/jobs";
import {
  expectBooksAndStockConsistent,
  newCustomer,
  ok,
  place,
  q,
  sellerOrderStatus,
  shop,
  stock,
} from "./helpers";

describe("background jobs", () => {
  afterAll(expectBooksAndStockConsistent);

  it("cancels an online order left unpaid for 15 minutes and gives the stock back", async () => {
    const s = await shop(101);
    const v = s.variants[0]!;
    const before = await stock(v.id);
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    expect((await stock(v.id)).reserved).toBe(before.reserved + 1);

    await expireUnpaidOrders(db);
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("payment_pending");

    await q(`update seller_orders set created_at = now() - interval '16 minutes' where id = $1`, [
      o.sellerOrderIds[0],
    ]);
    expect(await expireUnpaidOrders(db)).toBeGreaterThanOrEqual(1);
    expect(await sellerOrderStatus(o.sellerOrderIds[0]!)).toBe("cancelled");
    expect((await stock(v.id)).reserved).toBe(before.reserved);
    const [p] = await q<{ status: string }>(`select status from payments where order_id = $1`, [
      o.orderId,
    ]);
    expect(p?.status).toBe("failed");
  });

  it("cancels a paid order the shop never accepted, then refunds it with a balanced reversal", async () => {
    const s = await shop(102);
    const v = s.variants[0]!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
    const so = o.sellerOrderIds[0]!;
    expect(await sellerOrderStatus(so)).toBe("confirmed");

    await q(`update seller_orders set accept_by = now() - interval '1 minute' where id = $1`, [so]);
    expect(await cancelUnacceptedOrders(db)).toBeGreaterThanOrEqual(1);
    expect(await sellerOrderStatus(so)).toBe("cancelled");

    const [rf] = await q<{ id: string; status: string; amount_paise: string }>(
      `select id, status, amount_paise from refunds where seller_order_id = $1`,
      [so],
    );
    expect(rf?.status).toBe("pending");

    const res = await sendPendingRefunds(db);
    expect(res.processed).toBeGreaterThanOrEqual(1);
    const [done] = await q<{ status: string; provider_refund_id: string }>(
      `select status, provider_refund_id from refunds where id = $1`,
      [rf!.id],
    );
    expect(done?.status).toBe("processed");
    expect(done?.provider_refund_id).toMatch(/^sim_rfnd_/);
    const [pay] = await q<{ status: string }>(`select status from payments where order_id = $1`, [
      o.orderId,
    ]);
    expect(pay?.status).toBe("refunded");

    // Capture and refund cancel out: every account touched by this order nets to zero.
    const net = await q<{ code: string; net: string }>(
      `select a.code, sum(l.debit_paise - l.credit_paise) as net from journal_entries e join ledger_lines l on l.entry_id = e.id
       join ledger_accounts a on a.id = l.account_id where e.idempotency_key in ($1, $2) group by a.code`,
      [`capture:${so}`, `refund:${rf!.id}`],
    );
    expect(net.length).toBeGreaterThan(0);
    expect(net.every((r) => Number(r.net) === 0)).toBe(true);

    // Running again does nothing more.
    await sendPendingRefunds(db);
    const [count] = await q<{ n: string }>(
      `select count(*) as n from journal_entries where idempotency_key = $1`,
      [`refund:${rf!.id}`],
    );
    expect(Number(count!.n)).toBe(1);
  });

  it("reports a 1-hour order once, in the minute its promised time passes", async () => {
    const s = await shop(103);
    const c = await newCustomer();
    const o = await place(c, [{ variantId: s.variants[0]!.id, qty: 1 }], "cod");
    const so = o.sellerOrderIds[0]!;
    await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
    await q(`update seller_orders set promised_by = now() - interval '30 seconds' where id = $1`, [
      so,
    ]);
    expect(await reportLateDeliveries(db)).toBeGreaterThanOrEqual(1);
    expect(await reportLateDeliveries(db, new Date(Date.now() + 120_000))).toBe(0);
  });
});
