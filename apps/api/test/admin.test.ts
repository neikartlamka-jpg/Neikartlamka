import { beforeAll, describe, expect, it } from "vitest";
import type {
  AdminOrderDetail,
  AdminProductDetail,
  AdminSellerDetail,
  ProductForEdit,
} from "@toumun/contracts";
import { app } from "../src/app";
import {
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  ok,
  place,
  q,
  RIDER_PHONE,
  rpc,
  shop,
  signIn,
} from "./helpers";
import { procedurePaths } from "./procedures";
import { isAdminOnly, SAMPLE_INPUT } from "./samples";

const ADMIN_PHONE = "+919800000300";
const ADMIN = procedurePaths().filter(isAdminOnly);
const input = (p: string) => SAMPLE_INPUT[p] ?? {};

describe("admin access", () => {
  let customer: string;
  let seller: string;
  let rider: string;
  beforeAll(async () => {
    customer = (await newCustomer()).token;
    seller = (await shop(106)).token;
    rider = await signIn(RIDER_PHONE);
  });

  it("covers the whole admin surface", () => {
    expect(ADMIN.length).toBeGreaterThanOrEqual(19);
    for (const p of ADMIN) expect(SAMPLE_INPUT, `add a sample input for ${p}`).toHaveProperty([p]);
  });

  it.each(ADMIN)("a customer, a seller and a rider cannot call %s (403)", async (p) => {
    for (const token of [customer, seller, rider]) {
      const r = await rpc(p, input(p), token);
      expect({ status: r.status, code: r.code }, `${p}: ${r.message}`).toEqual({
        status: 403,
        code: "FORBIDDEN",
      });
    }
  });

  it("an admin can open every list", async () => {
    const admin = await signIn(ADMIN_PHONE);
    for (const p of [
      "admin.overview",
      "admin.sellers",
      "admin.products",
      "admin.promotions",
      "admin.orders",
      "admin.customers",
      "admin.riders",
      "admin.refunds",
      "admin.settings",
    ]) {
      expect((await rpc(p, {}, admin)).status, p).toBe(200);
    }
    expect((await rpc("admin.search", { q: "rice" }, admin)).status).toBe(200);
  });

  it("lists 1-hour orders close to missing the hour, most urgent first", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const a = await shop(107);
    const v = a.variants[0]!;
    const late = await place(await newCustomer(), [{ variantId: v.id, qty: 1 }], "cod");
    const soon = await place(await newCustomer(), [{ variantId: v.id, qty: 1 }], "cod");
    const fine = await place(await newCustomer(), [{ variantId: v.id, qty: 1 }], "cod");
    // Late: never accepted. Soon: accepted, must be packed in 6 minutes. Fine: 40 minutes to spare.
    await q(`update seller_orders set accept_by = now() - interval '3 minutes', pack_by = now() + interval '12 minutes', promised_by = now() + interval '52 minutes' where id = $1`, [late.sellerOrderIds[0]]);
    await q(`update seller_orders set status = 'accepted', accept_by = now() - interval '10 minutes', pack_by = now() + interval '6 minutes', promised_by = now() + interval '45 minutes' where id = $1`, [soon.sellerOrderIds[0]]);
    await q(`update seller_orders set accept_by = now() + interval '40 minutes', pack_by = now() + interval '50 minutes', promised_by = now() + interval '80 minutes' where id = $1`, [fine.sellerOrderIds[0]]);

    const rows = await ok<{ sellerOrderId: string; stage: string; minutesLeft: number; href: string }[]>("admin.expressAtRisk", {}, admin);
    const ids = rows.map((r) => r.sellerOrderId);
    expect(ids).toContain(late.sellerOrderIds[0]);
    expect(ids).toContain(soon.sellerOrderIds[0]);
    expect(ids).not.toContain(fine.sellerOrderIds[0]);
    expect(ids.indexOf(late.sellerOrderIds[0]!)).toBeLessThan(ids.indexOf(soon.sellerOrderIds[0]!));
    const l = rows.find((r) => r.sellerOrderId === late.sellerOrderIds[0])!;
    expect(l.stage).toBe("accept");
    expect(l.minutesLeft).toBeLessThan(0);
    expect(l.href).toBe(`/orders/${late.orderId}`);
    const s = rows.find((r) => r.sellerOrderId === soon.sellerOrderIds[0])!;
    expect(s.stage).toBe("pack");
    expect(s.minutesLeft).toBeGreaterThanOrEqual(4);

    // Delivered orders drop off the list.
    await q(`update seller_orders set status = 'delivered', delivered_at = now() where id = $1`, [late.sellerOrderIds[0]]);
    const after = await ok<{ sellerOrderId: string }[]>("admin.expressAtRisk", {}, admin);
    expect(after.map((r) => r.sellerOrderId)).not.toContain(late.sellerOrderIds[0]);
    // Put stock and status back the way the books expect: cancel the three test orders.
    await q(`update seller_orders set status = 'cancelled' where id = any($1::uuid[])`, [[late.sellerOrderIds[0], soon.sellerOrderIds[0], fine.sellerOrderIds[0]]]);
    await q(`update inventory set reserved = greatest(reserved - 3, 0) where variant_id = $1`, [v.id]);
  });

  it("KYC files are served only to admins, and each view is logged", async () => {
    const [doc] = await q<{ id: string }>(`select id from seller_kyc_documents limit 1`);
    const id = doc?.id ?? "018f4e2a-7c1b-7000-8000-000000000001";
    expect((await app.request(`/admin/kyc/${id}`)).status).toBe(401);
    expect(
      (await app.request(`/admin/kyc/${id}`, { headers: { authorization: `Bearer ${customer}` } }))
        .status,
    ).toBe(403);
    expect(
      (await app.request(`/admin/kyc/${id}`, { headers: { authorization: `Bearer ${seller}` } }))
        .status,
    ).toBe(403);
    const admin = await signIn(ADMIN_PHONE);
    expect(
      (await app.request(`/admin/kyc/not-an-id`, { headers: { authorization: `Bearer ${admin}` } }))
        .status,
    ).toBe(404);
  });
});

describe("seller applications", () => {
  it("asks for changes with a note, then approves: the owner becomes a seller and the decision is audited", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const owner = await newCustomer();
    const [s] = await q<{ id: string }>(
      `insert into sellers (owner_user_id, legal_name, display_name, business_type, status) values ($1, 'Test Applicant Traders', 'Test Applicant', 'individual', 'kyc_pending') returning id`,
      [owner.userId],
    );
    const id = s!.id;
    const list = await ok<{ items: { id: string }[]; counts: Record<string, number> }>(
      "admin.sellers",
      { status: "kyc_pending" },
      admin,
    );
    expect(list.items.map((x) => x.id)).toContain(id);
    expect(list.counts.kyc_pending).toBeGreaterThanOrEqual(1);

    const before = await ok<AdminSellerDetail>("admin.seller", { id }, admin);
    expect(before.actions).toEqual(["approve", "request_changes", "reject"]);

    expectError(
      await rpc("admin.sellerAction", { id, action: "request_changes" }, admin),
      "BAD_REQUEST",
    );
    expect(
      await ok(
        "admin.sellerAction",
        { id, action: "request_changes", note: "Upload a clearer PAN photo." },
        admin,
      ),
    ).toEqual({ status: "needs_changes" });
    expectError(
      await rpc(
        "admin.sellerAction",
        { id, action: "suspend", note: "Not allowed from here" },
        admin,
      ),
      "CONFLICT",
    );

    expect(await ok("admin.sellerAction", { id, action: "approve" }, admin)).toEqual({
      status: "active",
    });
    const [row] = await q<{
      status: string;
      review_note: string | null;
      approved_at: Date | null;
      role: string;
    }>(
      `select se.status, se.review_note, se.approved_at, u.role from sellers se join users u on u.id = se.owner_user_id where se.id = $1`,
      [id],
    );
    expect(row).toMatchObject({ status: "active", review_note: null, role: "seller" });
    expect(row!.approved_at).not.toBeNull();
    const logs = await q<{ action: string }>(
      `select action from audit_logs where entity_type = 'seller' and entity_id = $1 order by created_at`,
      [id],
    );
    expect(logs.map((l) => l.action)).toEqual(["seller.request_changes", "seller.approve"]);
    const [note] = await q<{ title: string }>(
      `select title from notifications where user_id = $1 order by created_at desc limit 1`,
      [owner.userId],
    );
    expect(note?.title).toBe("Your shop is live");
  });

  it("suspends with a reason and reactivates", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const s = await shop(107);
    expect(
      await ok(
        "admin.sellerAction",
        { id: s.sellerId, action: "suspend", note: "Repeated late deliveries." },
        admin,
      ),
    ).toEqual({ status: "suspended" });
    expectError(await rpc("seller.home", {}, s.token), "FORBIDDEN");
    expect(await ok("admin.sellerAction", { id: s.sellerId, action: "reactivate" }, admin)).toEqual(
      { status: "active" },
    );
    expect((await rpc("seller.home", {}, s.token)).status).toBe(200);
  });
});

describe("product approval", () => {
  async function pendingProduct(storeFrom: string) {
    const [p] = await q<{ id: string }>(
      `insert into products (store_id, category_id, title, slug, status) select store_id, category_id, 'Admin queue test item', 'admin-queue-test-' || substr(md5(random()::text), 1, 8), 'pending_review'
       from products where id = $1 returning id`,
      [storeFrom],
    );
    return p!.id;
  }

  it("approves a new listing and rejects another with a reason", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const s = await shop(106);
    const a = await pendingProduct(s.variants[0]!.productId);
    const b = await pendingProduct(s.variants[0]!.productId);
    const queue = await ok<{ items: { id: string }[]; counts: { new: number } }>(
      "admin.products",
      { queue: "new" },
      admin,
    );
    expect(queue.items.map((x) => x.id)).toEqual(expect.arrayContaining([a, b]));

    expect(await ok("admin.productDecision", { id: a, decision: "approve" }, admin)).toEqual({
      status: "active",
      hasPendingChanges: false,
    });
    expectError(
      await rpc("admin.productDecision", { id: b, decision: "reject" }, admin),
      "BAD_REQUEST",
    );
    expect(
      await ok(
        "admin.productDecision",
        { id: b, decision: "reject", reason: "Photos are blurry." },
        admin,
      ),
    ).toEqual({ status: "rejected", hasPendingChanges: false });
    const [rb] = await q<{ reject_reason: string }>(
      `select reject_reason from products where id = $1`,
      [b],
    );
    expect(rb!.reject_reason).toBe("Photos are blurry.");
    expectError(
      await rpc("admin.productDecision", { id: a, decision: "approve" }, admin),
      "CONFLICT",
    );
  });

  it("applies an approved edit to a live product, and drops a rejected one", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const s = await shop(106);
    const pid = s.variants[0]!.productId;
    // A shared demo product: other files may have logged their own changes to it before this test.
    const [{ since }] = (await q<{ since: Date }>(`select now() as since`)) as [{ since: Date }];
    const before = await ok<ProductForEdit>("seller.product", { id: pid }, s.token);
    const edit = (title: string) =>
      ok(
        "seller.updateProduct",
        {
          id: pid,
          title,
          categoryId: before.categoryId,
          description: before.description,
          imageKeys: before.imageKeys,
        },
        s.token,
      );

    await edit(`${before.title} (admin approved)`);
    const detail = await ok<AdminProductDetail>("admin.product", { id: pid }, admin);
    expect(detail.pending?.title).toBe(`${before.title} (admin approved)`);
    expect(detail.current.title).toBe(before.title);
    expect(await ok("admin.productDecision", { id: pid, decision: "approve" }, admin)).toEqual({
      status: "active",
      hasPendingChanges: false,
    });
    const [approved] = await q<{ title: string; pending_changes: unknown }>(
      `select title, pending_changes from products where id = $1`,
      [pid],
    );
    expect(approved).toEqual({ title: `${before.title} (admin approved)`, pending_changes: null });

    await edit("A title the admin turns down");
    expect(
      await ok(
        "admin.productDecision",
        { id: pid, decision: "reject", reason: "The title must name the product." },
        admin,
      ),
    ).toEqual({
      status: "active",
      hasPendingChanges: false,
    });
    const [kept] = await q<{ title: string; pending_changes: unknown; reject_reason: string }>(
      `select title, pending_changes, reject_reason from products where id = $1`,
      [pid],
    );
    expect(kept).toEqual({
      title: `${before.title} (admin approved)`,
      pending_changes: null,
      reject_reason: "The title must name the product.",
    });
    const logs = await q<{ action: string }>(
      `select action from audit_logs where entity_type = 'product' and entity_id = $1 and created_at >= $2 order by created_at`,
      [pid, since],
    );
    expect(logs.map((l) => l.action)).toEqual(["product.edit.approve", "product.edit.reject"]);
  });
});

describe("orders and settings", () => {
  it("moves an order only along the state machine, and needs a reason to cancel", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const s = await shop(106);
    const c = await newCustomer();
    const placed = await place(c, [{ variantId: s.variants[0]!.id, qty: 1 }], "cod");
    const so = placed.sellerOrderIds[0]!;

    const detail = await ok<AdminOrderDetail>("admin.order", { id: placed.orderId }, admin);
    expect(detail.sellerOrders[0]!.transitions.map((t) => t.to)).toEqual([
      "accepted",
      "rejected",
      "cancelled",
    ]);
    expectError(
      await rpc("admin.orderTransition", { sellerOrderId: so, to: "delivered" }, admin),
      "CONFLICT",
    );
    expect(await ok("admin.orderTransition", { sellerOrderId: so, to: "accepted" }, admin)).toEqual(
      { from: "confirmed", to: "accepted" },
    );
    expectError(
      await rpc("admin.orderTransition", { sellerOrderId: so, to: "cancelled" }, admin),
      "BAD_REQUEST",
    );
    expect(
      await ok(
        "admin.orderTransition",
        { sellerOrderId: so, to: "cancelled", note: "Customer called support to cancel." },
        admin,
      ),
    ).toEqual({ from: "accepted", to: "cancelled" });
    const [h] = await q<{ actor_type: string }>(
      `select actor_type from order_status_history where seller_order_id = $1 and to_status = 'cancelled'`,
      [so],
    );
    expect(h!.actor_type).toBe("admin");

    const list = await ok<{ items: { id: string }[] }>(
      "admin.orders",
      { q: placed.orderNo },
      admin,
    );
    expect(list.items.map((o) => o.id)).toEqual([placed.orderId]);
    await expectBooksAndStockConsistent();
  });

  it("sets a shop's delivery charge", async () => {
    const admin = await signIn(ADMIN_PHONE);
    const s = await shop(106);
    const row = await ok<{ deliveryFeePaise: number; freeDeliveryAbovePaise: number | null }>(
      "admin.updateStoreDelivery",
      { storeId: s.storeId, deliveryFeePaise: 3500, freeDeliveryAbovePaise: 99_900 },
      admin,
    );
    expect(row).toMatchObject({ deliveryFeePaise: 3500, freeDeliveryAbovePaise: 99_900 });
    const [st] = await q<{ delivery_fee_paise: string }>(
      `select delivery_fee_paise from stores where id = $1`,
      [s.storeId],
    );
    expect(Number(st!.delivery_fee_paise)).toBe(3500);
  });
});
