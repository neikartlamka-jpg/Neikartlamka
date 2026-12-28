import { describe, expect, it } from "vitest";
import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { refundNeedsApproval } from "../src/modules/orders/service";
import { expectError, newCustomer, ok, place, q, rpc, shop, signIn } from "./helpers";

const ADMIN_PHONE = "+919800000300";

/** A paid online order, packed, then cancelled at the customer's request with the shop's approval. */
async function cancelledAfterPacking(n: 101 | 103 | 107) {
  const s = await shop(n);
  const v = s.variants.find((x) => x.available >= 3)!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
  await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  const so = o.sellerOrderIds[0]!;
  await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
  await ok("seller.orderAction", { id: so, action: "pack" }, s.token);
  await ok("orders.requestCancel", { sellerOrderId: so, reason: "Ordered by mistake" }, c.token);
  await ok("seller.cancelRequestDecision", { id: so, decision: "approve" }, s.token);
  const [rf] = await q<{ id: string; status: string }>(`select id, status from refunds where seller_order_id = $1`, [so]);
  return { s, c, so, refundId: rf!.id, status: rf!.status };
}

describe("refund approval (phase1plan.md 9.3)", () => {
  it("automatic rules: rejection and cancelling before packing; everything else waits for an admin", () => {
    expect(refundNeedsApproval("confirmed", "rejected", "seller")).toBe(false);
    expect(refundNeedsApproval("confirmed", "cancelled", "customer")).toBe(false);
    expect(refundNeedsApproval("accepted", "cancelled", "system")).toBe(false);
    expect(refundNeedsApproval("packed", "cancelled", "seller")).toBe(true);
    expect(refundNeedsApproval("return_received", "refunded", "system")).toBe(true);
    expect(refundNeedsApproval("packed", "cancelled", "admin")).toBe(false);
  });

  it("a refund outside the rules waits, is not sent, and the admin approves it into the send queue", async () => {
    const { refundId, status } = await cancelledAfterPacking(101);
    expect(status).toBe("awaiting_approval");

    // The worker never sends a refund that is waiting for approval.
    await sendPendingRefunds(db);
    expect((await q<{ status: string }>(`select status from refunds where id = $1`, [refundId]))[0]!.status).toBe("awaiting_approval");

    const admin = await signIn(ADMIN_PHONE);
    const list = await ok<{ items: { id: string; status: string }[]; counts: Record<string, number> }>(
      "admin.refunds",
      { status: "awaiting_approval" },
      admin,
    );
    expect(list.items.some((x) => x.id === refundId)).toBe(true);
    expect(list.counts.awaiting_approval).toBeGreaterThan(0);

    const row = await ok<{ status: string; decidedBy: string | null; decidedAt: string | null }>(
      "admin.refundDecision",
      { id: refundId, decision: "approve" },
      admin,
    );
    expect(row.status).toBe("pending");
    expect(row.decidedAt).not.toBeNull();

    // Deciding twice is a conflict.
    expectError(await rpc("admin.refundDecision", { id: refundId, decision: "approve" }, admin), "CONFLICT");

    const [log] = await q<{ n: number }>(
      `select count(*)::int as n from audit_logs where entity_type = 'refund' and entity_id = $1 and action = 'refund.approve'`,
      [refundId],
    );
    expect(log!.n).toBe(1);

    await sendPendingRefunds(db);
    expect((await q<{ status: string }>(`select status from refunds where id = $1`, [refundId]))[0]!.status).toBe("processed");
  });

  it("rejecting needs a reason, is audited and tells the customer", async () => {
    const { c, refundId } = await cancelledAfterPacking(103);
    const admin = await signIn(ADMIN_PHONE);
    expectError(await rpc("admin.refundDecision", { id: refundId, decision: "reject" }, admin), "BAD_REQUEST");
    const row = await ok<{ status: string; decisionNote: string | null }>(
      "admin.refundDecision",
      { id: refundId, decision: "reject", note: "Item was already dispatched to the courier" },
      admin,
    );
    expect(row).toMatchObject({ status: "rejected", decisionNote: "Item was already dispatched to the courier" });
    const [log] = await q<{ reason: string }>(`select reason from audit_logs where entity_type = 'refund' and entity_id = $1 and action = 'refund.reject'`, [refundId]);
    expect(log?.reason).toBe("Item was already dispatched to the courier");
    const [note] = await q<{ n: number }>(
      `select count(*)::int as n from notifications where user_id = $1 and template_code = 'order.refund_decided' and channel = 'inapp'`,
      [c.userId],
    );
    expect(note!.n).toBe(1);
  });

  it("a shop cannot decide refunds", async () => {
    const { s, refundId } = await cancelledAfterPacking(107);
    expectError(await rpc("admin.refundDecision", { id: refundId, decision: "approve" }, s.token), "FORBIDDEN");
  });
});
