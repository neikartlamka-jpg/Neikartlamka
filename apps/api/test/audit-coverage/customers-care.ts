import { db } from "../../src/db";
import { buildQueuedExports } from "../../src/lib/exports";
import { newCustomer, ok, place, q, shop } from "../helpers";
import type { Ctx, Group } from "./framework";

/**
 * Customers, data requests, customer care, review moderation, support tickets, refund and return decisions
 * (phase2plan.md 4.5, 4.6). Every fixture is new (customers, orders, tickets, a photo row); the seeded review used
 * for moderation is put back the way it was by the last step that touches it.
 */

/** A fresh customer with a one-word name, so the block / erase confirmation word is that name. */
async function named(name: string) {
  const c = await newCustomer();
  await q(`update users set name = $1 where id = $2`, [name, c.userId]);
  return c;
}

/** A paid online order, packed, then cancelled at the customer's request: its refund waits for an admin (refund-approval.test.ts). */
async function refundWaiting() {
  const s = await shop(103);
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
  if (rf?.status !== "awaiting_approval") throw new Error(`refund fixture: ${JSON.stringify(rf)}`);
  return { so, refundId: rf.id };
}

/**
 * A COD order the shop packed (stock leaves the shelf), marked delivered, returned by the customer and the return
 * rejected by the shop: an admin can overrule it (admin-ops.test.ts drives the same flow with a real rider).
 */
async function returnRejected() {
  const s = await shop(101);
  const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
  const so = o.sellerOrderIds[0]!;
  for (const action of ["accept", "pack", "ready"]) await ok("seller.orderAction", { id: so, action }, s.token);
  await q(`update seller_orders set status = 'delivered', delivered_at = now(), return_by = now() + interval '7 days' where id = $1`, [so]);
  await ok("orders.requestReturn", { sellerOrderId: so, reasonCode: "damaged", note: "The box was crushed.", refundUpi: "customer@okaxis" }, c.token);
  const [ret] = await q<{ id: string }>(`select id from returns where seller_order_id = $1`, [so]);
  await ok("seller.returnDecision", { id: ret!.id, decision: "reject", note: "Item was used" }, s.token);
  return ret!.id;
}

const fx = (c: Ctx) => c.fx;

export const group: Group = {
  name: "customers-care",
  async setup(c) {
    const f = c.fx;
    f.cust = await named("Auditcustomer");
    f.exportCust = await named("Auditexport");
    f.fixCust = await named("Auditmisspelt");
    f.eraseCust = await named("Auditerase");
    f.ticketCust = await newCustomer();
    f.reporter = await newCustomer();
    const [rv] = await q<{ id: string; status: string }>(`select id, status from reviews where status = 'published' order by created_at limit 1`);
    f.reviewId = rv!.id;
    await ok("account.reportReview", { reviewId: f.reviewId, reason: "abusive", note: "Audit coverage report" }, f.reporter.token);
    const [m] = await q<{ id: string }>(
      `insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, status) values ('review', $1, $2, 'reviews/audit-coverage.webp', 'image/webp', 'hidden') returning id`,
      [f.reviewId, f.reporter.userId],
    );
    f.mediaId = m!.id;
    f.refund = await refundWaiting();
    f.returnId = await returnRejected();
    f.keyword = `zzaudit${Date.now()}`;
  },
  async teardown(c) {
    if (c.fx.mediaId) await q(`delete from media where id = $1`, [c.fx.mediaId]);
  },
  steps: [
    // Customers (customers.manage)
    { path: "admin.customer.setTestUser", label: "mark", input: (c) => ({ id: fx(c).cust.userId, isTest: true, reason: "Staff phone" }) },
    { path: "admin.customer.setTestUser", label: "unmark", input: (c) => ({ id: fx(c).cust.userId, isTest: false }) },
    { path: "admin.customer.setCodBlock", label: "block", input: (c) => ({ id: fx(c).cust.userId, blocked: true, reason: "Refused two COD orders" }) },
    { path: "admin.customer.setCodBlock", label: "unblock", input: (c) => ({ id: fx(c).cust.userId, blocked: false, reason: "Paid the shop back" }) },
    { path: "admin.customer.revokeSessions", input: (c) => ({ id: fx(c).cust.userId, reason: "Lost phone" }) },
    { path: "admin.customer.setBlock", label: "block", input: (c) => ({ id: fx(c).cust.userId, blocked: true, reason: "Abusive to riders", confirm: "Auditcustomer" }) },
    { path: "admin.customer.setBlock", label: "unblock", input: (c) => ({ id: fx(c).cust.userId, blocked: false, reason: "Apologised" }) },

    // Data requests (DPDP)
    {
      path: "admin.dataRequests.create",
      label: "export",
      input: (c) => ({ userId: fx(c).exportCust.userId, kind: "export", source: "email", details: "Asked by email for a copy" }),
      after: (out: { id: string }, c) => (fx(c).exportReq = out.id),
    },
    { path: "admin.dataRequests.update", input: (c) => ({ id: fx(c).exportReq, action: "start" }) },
    {
      path: "admin.dataRequests.makeExport",
      input: (c) => ({ id: fx(c).exportReq, format: "csv" }),
      // The worker builds the file; the request can be completed once it is ready.
      after: () => buildQueuedExports(db, 20),
    },
    { path: "admin.dataRequests.complete", input: (c) => ({ id: fx(c).exportReq, note: "File emailed to the customer" }) },
    {
      path: "admin.dataRequests.create",
      label: "correction",
      input: (c) => ({ userId: fx(c).fixCust.userId, kind: "correction", details: "My name is spelt wrong" }),
      after: (out: { id: string }, c) => (fx(c).fixReq = out.id),
    },
    { path: "admin.dataRequests.correct", input: (c) => ({ id: fx(c).fixReq, name: "Auditfixed", note: "Checked by phone" }) },
    {
      path: "admin.dataRequests.create",
      label: "deletion",
      input: (c) => ({ userId: fx(c).eraseCust.userId, kind: "deletion", source: "email", details: "Delete everything" }),
      after: (out: { id: string }, c) => (fx(c).eraseReq = out.id),
    },
    { path: "admin.dataRequests.erase", input: (c) => ({ id: fx(c).eraseReq, confirm: "Auditerase", note: "Verified by phone call" }) },

    // Customer care: a grievance and a dispute
    {
      path: "admin.care.action",
      label: "acknowledge grievance",
      input: async (c) => {
        const t = await ok<{ id: string }>("support.report", { topic: "other", message: "The seller was rude and refused to take back a broken item.", grievance: true }, fx(c).ticketCust.token);
        fx(c).grievanceId = t.id;
        return { id: t.id, action: "acknowledge" };
      },
    },
    { path: "admin.care.message", input: (c) => ({ id: fx(c).grievanceId, body: "We are looking into it." }) },
    { path: "admin.care.action", label: "resolve grievance", input: (c) => ({ id: fx(c).grievanceId, action: "resolve", note: "Shop collected the item and refunded" }) },
    {
      path: "admin.care.openDispute",
      input: (c) => ({ sellerOrderId: fx(c).refund.so, subject: "Item cancelled late", message: "Customer says the order was cancelled after packing. Shop, please reply." }),
      after: (out: { id: string }, c) => (fx(c).disputeId = out.id),
    },
    { path: "admin.care.action", label: "resolve dispute", input: (c) => ({ id: fx(c).disputeId, action: "resolve", outcome: "withdrawn", note: "Customer took a voucher instead" }) },

    // Support tickets (the older inbox)
    {
      path: "admin.supportTicketUpdate",
      label: "acknowledge",
      input: async (c) => {
        const t = await ok<{ id: string }>("support.report", { topic: "other", message: "The app shows the wrong delivery time for my area." }, fx(c).ticketCust.token);
        fx(c).ticketId = t.id;
        return { id: t.id, status: "acknowledged", message: "Thanks, we're checking it." };
      },
    },
    { path: "admin.supportTicketUpdate", label: "close", input: (c) => ({ id: fx(c).ticketId, status: "closed" }) },

    // Reviews: a report kept, a photo shown and hidden again, keyword flags, hide and show
    { path: "admin.reviewReportDecision", input: (c) => ({ reviewId: fx(c).reviewId, decision: "keep", note: "Nothing abusive in it" }) },
    { path: "admin.reviewPhotoVisibility", label: "show", input: (c) => ({ mediaId: fx(c).mediaId, hidden: false }) },
    { path: "admin.reviewPhotoVisibility", label: "hide", input: (c) => ({ mediaId: fx(c).mediaId, hidden: true, note: "Shows a phone number" }) },
    {
      path: "admin.reviewModeration.addKeyword",
      input: (c) => ({ keyword: fx(c).keyword, reason: "Audit coverage word" }),
      after: (out: { id: string }, c) => (fx(c).keywordId = out.id),
    },
    { path: "admin.reviewModeration.removeKeyword", input: (c) => ({ id: fx(c).keywordId }) },
    { path: "admin.reviewModeration.setHidden", label: "hide", input: (c) => ({ reviewId: fx(c).reviewId, hidden: true, reason: "Abusive words" }) },
    { path: "admin.reviewModeration.setHidden", label: "show again", input: (c) => ({ reviewId: fx(c).reviewId, hidden: false, reason: "Reviewed again" }) },

    // Money back and returns
    { path: "admin.refundDecision", input: (c) => ({ id: fx(c).refund.refundId, decision: "reject", note: "Customer took a voucher instead" }) },
    { path: "admin.returnOverride", input: (c) => ({ id: fx(c).returnId, note: "Photos show it arrived damaged" }) },
  ],
  needsFlow: {},
};
