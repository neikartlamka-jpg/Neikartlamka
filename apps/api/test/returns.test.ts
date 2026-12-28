import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OrderView, ReturnInfo, SellerReturnRow, StaffInvite } from "@toumun/contracts";
import { returnEligibility } from "@toumun/domain";
import { app } from "../src/app";
import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { deliveryOtp } from "../src/modules/orders/service";
import { expectBooksAndStockConsistent, expectError, newCustomer, newPhone, ok, place, q, RIDER_PHONE, rpc, sellerOrderStatus, shop, signIn, stock, type Customer, type Shop, stepUpDone } from "./helpers";

/** Returns end to end (phase1plan.md 9.3), re-attempt and return-to-origin after a failed delivery (R3). */

const ADMIN_PHONE = "+919800000300";
const key = () => `ret-${randomUUID()}`;
let rider: string;
let admin: string;

async function readyForPickup(method: "cod" | "online", n: 101 | 103 = 101) {
  const s = await shop(n);
  const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], method);
  if (method === "online")
    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  const so = o.sellerOrderIds[0]!;
  for (const action of ["accept", "pack", "ready"])
    await ok("seller.orderAction", { id: so, action }, s.token);
  return { s, c, o, so, variantId: v.id };
}

/** Delivered by the rider, with a 7-day return window whatever the seeded category says. */
async function delivered(method: "cod" | "online", n: 101 | 103 = 101) {
  const x = await readyForPickup(method, n);
  await ok("rider.pickup", { sellerOrderId: x.so }, rider);
  await ok(
    "rider.deliver",
    { sellerOrderId: x.so, otp: deliveryOtp(x.so), cashCollected: method === "cod" },
    rider,
  );
  await q(`update seller_orders set return_by = delivered_at + interval '7 days' where id = $1`, [
    x.so,
  ]);
  return x;
}

async function photo(c: Customer, so: string, token = c.token) {
  const img = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#022A6D" } })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("sellerOrderId", so);
  form.set("file", new File([new Uint8Array(img)], "damage.png", { type: "image/png" }));
  return app.request("/upload/return-photo", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
}

async function hire(owner: Shop, role: "packer" | "catalog" | "manager") {
  const phone = newPhone();
  await stepUpDone(owner.token);
  await ok<StaffInvite>("staff.invite", { phone, role }, owner.token);
  const t = await signIn(phone);
  await ok("staff.me", {}, t);
  return t;
}

const view = async (c: Customer, orderId: string) =>
  (await ok<OrderView>("orders.get", { id: orderId }, c.token)).sellerOrders[0]!;

describe("returns", () => {
  beforeAll(async () => {
    rider = await signIn(RIDER_PHONE);
    admin = await signIn(ADMIN_PHONE);
  });
  afterAll(expectBooksAndStockConsistent);

  it("window rules: closes at the deadline; second-hand narrows to 2 days and 'not as described' with photos", () => {
    const d = new Date("2026-12-01T10:00:00Z");
    const by = new Date("2026-12-08T10:00:00Z");
    expect(
      returnEligibility({
        deliveredAt: d,
        returnBy: by,
        secondHand: false,
        now: new Date("2026-12-08T09:59:00Z"),
      }).open,
    ).toBe(true);
    expect(
      returnEligibility({
        deliveredAt: d,
        returnBy: by,
        secondHand: false,
        now: new Date("2026-12-08T10:01:00Z"),
      }).open,
    ).toBe(false);
    expect(
      returnEligibility({ deliveredAt: d, returnBy: d, secondHand: false, now: d }).deadline,
    ).toBeNull();
    const sh = returnEligibility({
      deliveredAt: d,
      returnBy: by,
      secondHand: true,
      now: new Date("2026-12-03T11:00:00Z"),
    });
    expect(sh).toMatchObject({ open: false, reasons: ["not_as_described"], photosRequired: true });
    expect(sh.deadline?.toISOString()).toBe("2026-12-03T10:00:00.000Z");
  });

  it("online order: request with a photo → shop approves → rider collects → shop receives → admin approves → refunded; ledger reversed", async () => {
    const { s, c, o, so } = await delivered("online");
    const offer = (await view(c, o.orderId)).returnOffer;
    expect(offer).toMatchObject({ open: true, photosRequired: false, needsRefundUpi: false });

    // Only the customer who placed the order can add photos or ask.
    const stranger = await newCustomer();
    expect((await photo(stranger, so)).status).toBe(404);
    const up = await photo(c, so);
    expect(up.status).toBe(200);
    const { mediaId } = (await up.json()) as { mediaId: string };
    expectError(
      await rpc(
        "orders.requestReturn",
        { sellerOrderId: so, reasonCode: "damaged" },
        stranger.token,
      ),
      "NOT_FOUND",
    );
    // A photo from another order can't be attached.
    expectError(
      await rpc(
        "orders.requestReturn",
        { sellerOrderId: so, reasonCode: "damaged", photoMediaIds: [randomUUID()] },
        c.token,
      ),
      "BAD_REQUEST",
    );

    const ret = await ok<ReturnInfo>(
      "orders.requestReturn",
      { sellerOrderId: so, reasonCode: "damaged", note: "Lid cracked", photoMediaIds: [mediaId] },
      c.token,
    );
    expect(ret).toMatchObject({
      status: "requested",
      reasonLabel: "Arrived damaged",
      photoIds: [mediaId],
    });
    expect(await sellerOrderStatus(so)).toBe("return_requested");
    expectError(
      await rpc("orders.requestReturn", { sellerOrderId: so, reasonCode: "damaged" }, c.token),
      "CONFLICT",
    );
    expect((await view(c, o.orderId)).return?.status).toBe("requested");
    const [told] = await q<{ n: number }>(
      `select count(*)::int as n from notifications where template_code = 'seller.return_requested' and body like $1`,
      [
        `%${(await q<{ sub_order_no: string }>(`select sub_order_no from seller_orders where id = $1`, [so]))[0]!.sub_order_no}%`,
      ],
    );
    expect(told!.n).toBeGreaterThan(0);

    // The photo: the customer, the shop and admins can open it; another customer and another shop can't.
    const get = (t: string) =>
      app.request(`/returns/photo/${mediaId}`, { headers: { authorization: `Bearer ${t}` } });
    expect((await get(c.token)).status).toBe(200);
    expect((await get(s.token)).status).toBe(200);
    expect((await get(admin)).status).toBe(200);
    expect((await get(stranger.token)).status).toBe(404);
    expect((await get((await shop(103)).token)).status).toBe(404);

    // The shop sees it on its Returns tab; a catalogue-only member can't; another shop can't decide it.
    const open = await ok<SellerReturnRow[]>("seller.returns", { tab: "open" }, s.token);
    const row = open.find((r) => r.id === ret.id)!;
    expect(row).toMatchObject({ canDecide: true, canMarkReceived: false, photoIds: [mediaId] });
    expectError(
      await rpc("seller.returns", { tab: "open" }, await hire(s, "catalog")),
      "FORBIDDEN",
    );
    expectError(
      await rpc(
        "seller.returnDecision",
        { id: ret.id, decision: "approve" },
        (await shop(103)).token,
      ),
      "NOT_FOUND",
    );
    // The shop can't jump ahead.
    expectError(await rpc("seller.returnReceived", { id: ret.id }, s.token), "CONFLICT");
    // A rider can't collect it before approval.
    expectError(await rpc("rider.returnPickup", { sellerOrderId: so }, rider), "CONFLICT");

    // A packer may decide.
    const packer = await hire(s, "packer");
    const approved = await ok<SellerReturnRow>(
      "seller.returnDecision",
      { id: ret.id, decision: "approve" },
      packer,
    );
    expect(approved.status).toBe("approved");
    expect(await sellerOrderStatus(so)).toBe("return_approved");
    expectError(
      await rpc(
        "seller.returnDecision",
        { id: ret.id, decision: "reject", note: "Changed mind" },
        s.token,
      ),
      "CONFLICT",
    );

    // The reverse job: offered to riders, collected from the customer, dropped at the shop.
    const jobs = await ok<{
      availableReturns: { sellerOrderId: string; kind: string; pickup: { name: string } }[];
    }>("rider.jobs", {}, rider);
    const job = jobs.availableReturns.find((j) => j.sellerOrderId === so);
    expect(job?.kind).toBe("return");
    const k = key();
    await ok("rider.returnPickup", { sellerOrderId: so, idempotencyKey: k }, rider);
    await ok("rider.returnPickup", { sellerOrderId: so, idempotencyKey: k }, rider);
    expect(await sellerOrderStatus(so)).toBe("return_picked");
    const mine = await ok<{ mine: { sellerOrderId: string; kind: string }[] }>(
      "rider.jobs",
      {},
      rider,
    );
    expect(mine.mine.find((j) => j.sellerOrderId === so)?.kind).toBe("return");
    await ok("rider.returnDropped", { sellerOrderId: so }, rider);
    expect(
      (await ok<{ mine: { sellerOrderId: string }[] }>("rider.jobs", {}, rider)).mine.some(
        (j) => j.sellerOrderId === so,
      ),
    ).toBe(false);

    const received = await ok<SellerReturnRow>("seller.returnReceived", { id: ret.id }, s.token);
    expect(received.status).toBe("received");
    expect(await sellerOrderStatus(so)).toBe("return_received");

    // The refund waits for an admin; the worker never sends it before.
    const [rf] = await q<{ id: string; status: string; amount_paise: string }>(
      `select id, status, amount_paise from refunds where seller_order_id = $1`,
      [so],
    );
    expect(rf!.status).toBe("awaiting_approval");
    await sendPendingRefunds(db);
    expect(await sellerOrderStatus(so)).toBe("return_received");

    const adminView = await ok<{
      items: { id: string; refund: { id: string; status: string } | null; photoIds: string[] }[];
    }>("admin.returns", { status: "received" }, admin);
    expect(adminView.items.find((x) => x.id === ret.id)?.refund).toMatchObject({
      id: rf!.id,
      status: "awaiting_approval",
    });
    expectError(await rpc("admin.returns", {}, s.token), "FORBIDDEN");

    await ok("admin.refundDecision", { id: rf!.id, decision: "approve" }, admin);
    await sendPendingRefunds(db);
    expect(await sellerOrderStatus(so)).toBe("refunded");
    expect((await view(c, o.orderId)).return?.status).toBe("refunded");

    // The refund entry mirrors the capture line for line.
    const [cap] = await q<{ d: string }>(
      `select sum(l.debit_paise) as d from journal_entries e join ledger_lines l on l.entry_id = e.id where e.idempotency_key = $1`,
      [`capture:${so}`],
    );
    const [rev] = await q<{ d: string; c: string }>(
      `select sum(l.debit_paise) as d, sum(l.credit_paise) as c from journal_entries e join ledger_lines l on l.entry_id = e.id where e.idempotency_key = $1`,
      [`refund:${rf!.id}`],
    );
    expect(Number(rev!.d)).toBe(Number(cap!.d));
    expect(Number(rev!.c)).toBe(Number(rev!.d));
    const [net] = await q<{ n: number }>(
      `select count(*)::int as n from (select a.code, sum(l.debit_paise - l.credit_paise) as net from journal_entries e join ledger_lines l on l.entry_id = e.id
        join ledger_accounts a on a.id = l.account_id where e.idempotency_key in ($1, $2) group by a.code having sum(l.debit_paise - l.credit_paise) <> 0) x`,
      [`capture:${so}`, `refund:${rf!.id}`],
    );
    expect(net!.n).toBe(0);
  });

  it("cash order: a UPI ID is required; the shop can reject with a reason the customer sees", async () => {
    const { s, c, so } = await delivered("cod");
    expectError(
      await rpc("orders.requestReturn", { sellerOrderId: so, reasonCode: "quality" }, c.token),
      "BAD_REQUEST",
    );
    const ret = await ok<ReturnInfo>(
      "orders.requestReturn",
      { sellerOrderId: so, reasonCode: "quality", refundUpi: "test.customer@okbank" },
      c.token,
    );
    expectError(
      await rpc("seller.returnDecision", { id: ret.id, decision: "reject" }, s.token),
      "BAD_REQUEST",
    );
    const rej = await ok<SellerReturnRow>(
      "seller.returnDecision",
      { id: ret.id, decision: "reject", note: "Seal is broken and item used" },
      s.token,
    );
    expect(rej).toMatchObject({ status: "rejected", decisionNote: "Seal is broken and item used" });
    expect(await sellerOrderStatus(so)).toBe("return_rejected");
    const [n] = await q<{ n: number }>(
      `select count(*)::int as n from notifications where user_id = $1 and template_code = 'order.return_rejected' and channel = 'inapp'`,
      [c.userId],
    );
    expect(n!.n).toBe(1);
  });

  it("cash order refund: admin sends it to the UPI ID by hand, which reverses the cash entry and closes the return", async () => {
    const { s, c, so } = await delivered("cod");
    const ret = await ok<ReturnInfo>(
      "orders.requestReturn",
      { sellerOrderId: so, reasonCode: "wrong_item", refundUpi: "buyer@upi" },
      c.token,
    );
    await ok("seller.returnDecision", { id: ret.id, decision: "approve" }, s.token);
    await ok("rider.returnPickup", { sellerOrderId: so }, rider);
    await ok("seller.returnReceived", { id: ret.id }, s.token);
    const [rf] = await q<{ id: string; status: string; method: string; payment_id: string | null }>(
      `select id, status, method, payment_id from refunds where seller_order_id = $1`,
      [so],
    );
    expect(rf).toMatchObject({ status: "awaiting_approval", method: "upi", payment_id: null });
    const adminRow = (
      await ok<{ items: { id: string; refundUpi: string | null }[] }>("admin.returns", {}, admin)
    ).items.find((x) => x.id === ret.id);
    expect(adminRow?.refundUpi).toBe("buyer@upi");
    // The shop never sees where the money goes.
    const sellerRow = (
      await ok<SellerReturnRow[]>("seller.returns", { tab: "done" }, s.token)
    ).find((x) => x.id === ret.id)!;
    expect(sellerRow).not.toHaveProperty("refundUpi");
    expectError(
      await rpc("admin.refundDecision", { id: rf!.id, decision: "approve" }, admin),
      "BAD_REQUEST",
    );
    await ok(
      "admin.refundDecision",
      { id: rf!.id, decision: "approve", note: "UPI ref 123456789012" },
      admin,
    );
    expect(await sellerOrderStatus(so)).toBe("refunded");
    const [rev] = await q<{ n: number }>(
      `select count(*)::int as n from journal_entries where idempotency_key = $1`,
      [`refund:${rf!.id}`],
    );
    expect(rev!.n).toBe(1);
  });

  it("window expiry and wrong states are refused", async () => {
    const { c, so } = await delivered("online");
    await q(`update seller_orders set return_by = now() - interval '1 minute' where id = $1`, [so]);
    expectError(
      await rpc("orders.requestReturn", { sellerOrderId: so, reasonCode: "damaged" }, c.token),
      "CONFLICT",
    );
    const v = await readyForPickup("online");
    expectError(
      await rpc("orders.requestReturn", { sellerOrderId: v.so, reasonCode: "damaged" }, v.c.token),
      "CONFLICT",
    );
    expect((await photo(v.c, v.so)).status).toBe(409);
  });

  it("second-hand items: only 'not as described', with a photo", async () => {
    const { c, so } = await delivered("online", 103);
    const [p] = await q<{ id: string; condition: string | null }>(
      `select p.id, p.condition from order_items oi join products p on p.id = oi.product_id where oi.seller_order_id = $1`,
      [so],
    );
    await q(`update products set condition = 'good' where id = $1`, [p!.id]);
    try {
      expectError(
        await rpc("orders.requestReturn", { sellerOrderId: so, reasonCode: "quality" }, c.token),
        "BAD_REQUEST",
      );
      expectError(
        await rpc(
          "orders.requestReturn",
          { sellerOrderId: so, reasonCode: "not_as_described" },
          c.token,
        ),
        "BAD_REQUEST",
      );
      const { mediaId } = (await (await photo(c, so)).json()) as { mediaId: string };
      await ok(
        "orders.requestReturn",
        { sellerOrderId: so, reasonCode: "not_as_described", photoMediaIds: [mediaId] },
        c.token,
      );
    } finally {
      await q(`update products set condition = $2 where id = $1`, [p!.id, p!.condition]);
    }
  });
});

describe("failed delivery: re-attempt and return to the shop (R3)", () => {
  beforeAll(async () => {
    rider = await signIn(RIDER_PHONE);
  });

  it("re-attempt after a failure, then deliver", async () => {
    const { so } = await readyForPickup("cod");
    await ok("rider.pickup", { sellerOrderId: so }, rider);
    await ok("rider.fail", { sellerOrderId: so, reason: "Customer not home" }, rider);
    const k = key();
    await ok("rider.reattempt", { sellerOrderId: so, idempotencyKey: k }, rider);
    await ok("rider.reattempt", { sellerOrderId: so, idempotencyKey: k }, rider);
    expect(await sellerOrderStatus(so)).toBe("out_for_delivery");
    await ok(
      "rider.deliver",
      { sellerOrderId: so, otp: deliveryOtp(so), cashCollected: true },
      rider,
    );
    expect(await sellerOrderStatus(so)).toBe("delivered");
  });

  it("after the last allowed attempt only return-to-origin is offered; RTO restocks and queues the refund for an admin", async () => {
    const { so, variantId } = await readyForPickup("online");
    await ok("rider.pickup", { sellerOrderId: so }, rider);
    for (let i = 0; i < 3; i++) {
      await ok("rider.fail", { sellerOrderId: so, reason: "Wrong address" }, rider);
      if (i < 2) await ok("rider.reattempt", { sellerOrderId: so }, rider);
    }
    expectError(await rpc("rider.reattempt", { sellerOrderId: so }, rider), "CONFLICT");
    // Another rider can't touch it.
    expectError(
      await rpc("rider.startRto", { sellerOrderId: so }, await signIn(ADMIN_PHONE)),
      "NOT_FOUND",
    );
    expectError(await rpc("rider.finishRto", { sellerOrderId: so }, rider), "CONFLICT");
    await ok("rider.startRto", { sellerOrderId: so }, rider);
    const jobs = await ok<{ mine: { sellerOrderId: string; kind: string }[] }>(
      "rider.jobs",
      {},
      rider,
    );
    expect(jobs.mine.find((j) => j.sellerOrderId === so)?.kind).toBe("rto");
    const before = await stock(variantId);
    await ok("rider.finishRto", { sellerOrderId: so }, rider);
    expect(await sellerOrderStatus(so)).toBe("rto_delivered");
    expect((await stock(variantId)).onHand).toBe(before.onHand + 1);
    const [rf] = await q<{ status: string }>(
      `select status from refunds where seller_order_id = $1`,
      [so],
    );
    expect(rf?.status).toBe("awaiting_approval");
  });

  it("customers and shops can't use rider actions", async () => {
    const c = await newCustomer();
    expectError(
      await rpc("rider.reattempt", { sellerOrderId: randomUUID() }, c.token),
      "FORBIDDEN",
    );
  });
});
