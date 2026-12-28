import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PayoutsOverview, SellerInvoice } from "@toumun/contracts";
import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { financialYear, invoiceNumber } from "../src/modules/seller/earnings";
import { expectBooksAndStockConsistent, expectError, newCustomer, ok, place, q, rpc, shop, type Shop } from "./helpers";

describe("seller earnings, statements and invoices", () => {
  let a: Shop;
  let b: Shop;
  let item: Shop["variants"][number];
  beforeAll(async () => {
    [a, b] = await Promise.all([shop(104), shop(105)]);
    // This file places five orders on one product: take the cheapest that other files' open orders haven't sold out.
    item = a.variants.find((x) => x.available >= 5)!;
  });
  afterAll(expectBooksAndStockConsistent);

  it("works out the Indian financial year and invoice numbers", () => {
    expect(financialYear(new Date("2026-03-31T18:00:00Z"))).toBe("2025-26"); // 31 Mar 23:30 IST
    expect(financialYear(new Date("2026-03-31T18:31:00Z"))).toBe("2026-27"); // 1 Apr 00:01 IST
    expect(invoiceNumber("2026-27", 7)).toBe("NK2627-00007");
    expect(invoiceNumber("2026-27", 7).length).toBeLessThanOrEqual(16);
  });

  it("issues one invoice number per seller order, in sequence per seller and year", async () => {
    // One cash order at a time per customer, so two customers.
    const o1 = await place(await newCustomer(), [{ variantId: item.id, qty: 1 }], "cod");
    const o2 = await place(await newCustomer(), [{ variantId: item.id, qty: 1 }], "cod");
    const [x, again, y] = [
      await ok<SellerInvoice>("seller.invoice", { id: o1.sellerOrderIds[0]! }, a.token),
      await ok<SellerInvoice>("seller.invoice", { id: o1.sellerOrderIds[0]! }, a.token),
      await ok<SellerInvoice>("seller.invoice", { id: o2.sellerOrderIds[0]! }, a.token),
    ];
    expect(again.invoiceNo).toBe(x.invoiceNo);
    expect(x.invoiceNo).toMatch(/^NK\d{4}-\d{5}$/);
    const [s1, s2] = await q<{ seq: number }>(
      `select seq from invoices where seller_order_id = any($1::uuid[]) order by seq`,
      [[o1.sellerOrderIds[0], o2.sellerOrderIds[0]]],
    );
    expect(s2!.seq).toBe(s1!.seq + 1);
    expect(y.invoiceNo).not.toBe(x.invoiceNo);
    // Totals add up line by line and the tax is split into CGST and SGST for a local sale.
    expect(x.items.length).toBe(1);
    expect(x.taxablePaise + x.cgstPaise + x.sgstPaise).toBe(x.totalPaise);
    expect(x.placeOfSupply).toContain("14");

    // Another shop can't see or number this order.
    expectError(await rpc("seller.invoice", { id: o1.sellerOrderIds[0]! }, b.token), "NOT_FOUND");
    const n = await q(`select 1 from invoices where seller_order_id = $1`, [o1.sellerOrderIds[0]]);
    expect(n.length).toBe(1);
  });

  it("counts a paid order as owed only once it is delivered, and keeps it earned during a return", async () => {
    type Home = { balancePaise: number; totals: { earningsPaise: number; pendingPayoutPaise: number } };
    const before = await ok<Home>("seller.home", {}, a.token);
    const payBefore = await ok<PayoutsOverview>("seller.payouts", {}, a.token);
    const c = await newCustomer();
    const online = await place(c, [{ variantId: item.id, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: online.orderId, outcome: "success" }, c.token);
    const so = online.sellerOrderIds[0]!;
    const [row] = await q<{ payable_paise: string }>(`select payable_paise from seller_orders where id = $1`, [so]);
    const payable = Number(row!.payable_paise);
    expect(payable).toBeGreaterThan(0);

    // Paid but not delivered: on the way, not owed and not earned yet (the ledger already holds it).
    const paid = await ok<Home>("seller.home", {}, a.token);
    const payPaid = await ok<PayoutsOverview>("seller.payouts", {}, a.token);
    expect(paid.balancePaise).toBe(before.balancePaise);
    expect(paid.totals.pendingPayoutPaise).toBe(before.totals.pendingPayoutPaise);
    expect(paid.totals.earningsPaise).toBe(before.totals.earningsPaise);
    expect(payPaid.balancePaise).toBe(payBefore.balancePaise);
    expect(payPaid.upcomingPaise).toBe(payBefore.upcomingPaise + payable);

    // Delivered: owed and earned. (Packing takes the item out of stock, as the real flow does.)
    await q(
      `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
         from order_items oi where oi.seller_order_id = $1 and i.variant_id = oi.variant_id`,
      [so],
    );
    await q(`update seller_orders set status = 'delivered', delivered_at = now() where id = $1`, [so]);
    const done = await ok<Home>("seller.home", {}, a.token);
    expect(done.balancePaise).toBe(before.balancePaise + payable);
    expect(done.totals.earningsPaise).toBe(before.totals.earningsPaise + payable);

    // A return the customer has only asked for doesn't take the money away yet.
    await q(`update seller_orders set status = 'return_requested' where id = $1`, [so]);
    const asked = await ok<Home>("seller.home", {}, a.token);
    expect(asked.balancePaise).toBe(done.balancePaise);
    expect(asked.totals.earningsPaise).toBe(done.totals.earningsPaise);
    await q(`update seller_orders set status = 'delivered' where id = $1`, [so]);
  });

  it("shows seller-funded discounts, refund adjustments and payout history", async () => {
    const c = await newCustomer();
    const cod = await place(c, [{ variantId: item.id, qty: 1 }], "cod");
    await q(`update orders set coupon_funded_by = 'seller' where id = $1`, [cod.orderId]);
    await q(`update seller_orders set discount_paise = 500 where id = $1`, [cod.sellerOrderIds[0]]);
    // A real coupon is shared out over the lines too; keep the line discount in step so item-level reports still add up.
    await q(`update order_items set discount_paise = 500 where id = (select id from order_items where seller_order_id = $1 order by id limit 1)`, [cod.sellerOrderIds[0]]);

    const online = await place(c, [{ variantId: item.id, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: online.orderId, outcome: "success" }, c.token);
    const so = online.sellerOrderIds[0]!;
    const [pay] = await q<{ id: string }>(`select id from payments where order_id = $1 and status = 'captured'`, [online.orderId]);
    const [row] = await q<{ total_paise: string; payable_paise: string; sub_order_no: string }>(
      `select total_paise, payable_paise, sub_order_no from seller_orders where id = $1`,
      [so],
    );
    await q(`insert into refunds (payment_id, seller_order_id, amount_paise, reason, status) values ($1, $2, $3, 'Test refund', 'pending')`, [
      pay!.id,
      so,
      Number(row!.total_paise),
    ]);
    await sendPendingRefunds(db);

    await q(
      `insert into payouts (seller_id, period_start, period_end, gross_paise, commission_paise, gst_on_commission_paise, tcs_paise, tds_paise, adjustments_paise, net_paise, status, utr, paid_at)
       values ($1, now() - interval '7 days', now(), 10000, 1000, 180, 50, 50, -200, 8520, 'paid', 'UTR123', now())`,
      [a.sellerId],
    );

    const p = await ok<PayoutsOverview>("seller.payouts", {}, a.token);
    const [codRow] = await q<{ sub_order_no: string }>(`select sub_order_no from seller_orders where id = $1`, [cod.sellerOrderIds[0]]);
    expect(p.lines.find((l) => l.subOrderNo === codRow!.sub_order_no)?.discountFundedPaise).toBe(500);
    const refunded = p.lines.find((l) => l.subOrderNo === row!.sub_order_no)!;
    expect(refunded.refundedPaise).toBe(Number(row!.total_paise));
    expect(refunded.refundAdjustmentPaise).toBe(Number(row!.payable_paise));
    expect(p.history[0]).toMatchObject({ netPaise: 8520, adjustmentsPaise: -200, status: "paid", utr: "UTR123" });
    expect(p.account.shopName).toBe(a.name);

    // Another shop sees none of it.
    const other = await ok<PayoutsOverview>("seller.payouts", {}, b.token);
    expect(other.lines.some((l) => l.subOrderNo === row!.sub_order_no)).toBe(false);
    expect(other.history.some((h) => h.utr === "UTR123")).toBe(false);
  });
});
