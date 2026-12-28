import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { deliveryOtp } from "../src/modules/orders/service";
import { expectBooksAndStockConsistent, expectError, newCustomer, ok, place, q, RIDER_PHONE, rpc, sellerOrderStatus, shop, signIn } from "./helpers";

/**
 * The rider app queues actions taken without signal and replays them in order later (phase1plan.md 8.3).
 * Every replay carries the action's idempotency key, so a replay never applies twice.
 */
const key = () => `sync-${randomUUID()}`;

async function readyForPickup(method: "cod" | "online" = "cod") {
  // The best-stocked line of the biggest seeded shop, so these orders never empty a shelf other files rely on.
  const s = await shop(101);
  const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], method);
  if (method === "online") await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  const so = o.sellerOrderIds[0]!;
  for (const action of ["accept", "pack", "ready"]) await ok("seller.orderAction", { id: so, action }, s.token);
  return { s, c, o, so };
}

const history = (so: string, to: string) => q(`select 1 from order_status_history where seller_order_id = $1 and to_status = $2`, [so, to]);

describe("rider offline sync: idempotent replay", () => {
  let rider: string;
  beforeAll(async () => {
    rider = await signIn(RIDER_PHONE);
  });
  afterAll(expectBooksAndStockConsistent);

  it("pickup, then delivery with cash: replaying the same actions changes nothing", async () => {
    const { o, so, c } = await readyForPickup("cod");
    const pickKey = key();
    expect(await ok("rider.pickup", { sellerOrderId: so, idempotencyKey: pickKey }, rider)).toEqual({ ok: true });
    expect(await ok("rider.pickup", { sellerOrderId: so, idempotencyKey: pickKey }, rider)).toEqual({ ok: true });
    expect(await history(so, "out_for_delivery")).toHaveLength(1);

    // The customer sees who is bringing it while it is on the way.
    const view = await ok<{ sellerOrders: { rider: { name: string } | null }[] }>("orders.get", { id: o.orderId }, c.token);
    expect(view.sellerOrders[0]?.rider?.name).toBeTruthy();

    // Code typed offline was wrong: the server refuses it on sync and nothing is stored under the key.
    const wrong = deliveryOtp(so) === "0000" ? "1111" : "0000";
    const deliverKey = key();
    expectError(await rpc("rider.deliver", { sellerOrderId: so, otp: wrong, cashCollected: true, idempotencyKey: deliverKey }, rider), "BAD_REQUEST");
    expect(await q(`select 1 from idempotency_keys where key like $1`, [`%:${deliverKey}`])).toHaveLength(0);

    // The rider asks again; the right code is verified, then the replay (e.g. the answer was lost) is a no-op.
    const input = { sellerOrderId: so, otp: deliveryOtp(so), cashCollected: true, idempotencyKey: deliverKey };
    expect(await ok("rider.deliver", input, rider)).toEqual({ ok: true });
    expect(await ok("rider.deliver", input, rider)).toEqual({ ok: true });
    expect(await sellerOrderStatus(so)).toBe("delivered");
    expect(await history(so, "delivered")).toHaveLength(1);
    expect(await q(`select 1 from cod_collections where seller_order_id = $1`, [so])).toHaveLength(1);
    expect(await q(`select 1 from journal_entries where idempotency_key = $1`, [`cod_collect:${so}`])).toHaveLength(1);

    // The same key can't be reused for something else; a fresh attempt without a key is refused as before.
    expectError(await rpc("rider.deliver", { ...input, otp: wrong }, rider), "CONFLICT");
    expectError(await rpc("rider.deliver", { sellerOrderId: so, otp: input.otp, cashCollected: true }, rider), "CONFLICT");
  });

  it("a failed attempt replayed twice counts once", async () => {
    const { so } = await readyForPickup("online");
    await ok("rider.pickup", { sellerOrderId: so, idempotencyKey: key() }, rider);
    const k = key();
    const input = { sellerOrderId: so, reason: "Customer not at home", idempotencyKey: k };
    await ok("rider.fail", input, rider);
    await ok("rider.fail", input, rider);
    const [sh] = await q<{ attempts: number; failed_reason: string }>(`select attempts, failed_reason from shipments where seller_order_id = $1 and kind = 'forward'`, [so]);
    expect(sh).toEqual({ attempts: 1, failed_reason: "Customer not at home" });
    expect(await history(so, "delivery_failed")).toHaveLength(1);
  });

  it("keys belong to one action: another action with the same key is refused", async () => {
    const { so } = await readyForPickup("cod");
    const k = key();
    await ok("rider.pickup", { sellerOrderId: so, idempotencyKey: k }, rider);
    const other = await readyForPickup("cod");
    expectError(await rpc("rider.pickup", { sellerOrderId: other.so, idempotencyKey: k }, rider), "CONFLICT");
    expect(await sellerOrderStatus(other.so)).toBe("ready_for_pickup");
  });

  it("the proof photo uploads once per key, to the rider's own delivery only", async () => {
    const { so } = await readyForPickup("cod");
    await ok("rider.pickup", { sellerOrderId: so, idempotencyKey: key() }, rider);
    const png = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#336699" } }).png().toBuffer();
    const send = (token: string, sellerOrderId: string, k: string) => {
      const form = new FormData();
      form.append("file", new File([new Uint8Array(png)], "proof.png", { type: "image/png" }));
      form.append("sellerOrderId", sellerOrderId);
      form.append("idempotencyKey", k);
      return app.request("/upload/proof", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
    };
    const k = key();
    const first = await send(rider, so, k);
    expect(first.status).toBe(200);
    const again = await send(rider, so, k);
    expect(again.status).toBe(200);
    const a = (await first.json()) as { mediaId: string };
    const b = (await again.json()) as { mediaId: string };
    expect(b.mediaId).toBe(a.mediaId);
    expect(await q(`select 1 from media where owner_type = 'proof' and owner_id = $1`, [so])).toHaveLength(1);
    const [sh] = await q<{ proof_media_id: string }>(`select proof_media_id from shipments where seller_order_id = $1 and kind = 'forward'`, [so]);
    expect(sh?.proof_media_id).toBe(a.mediaId);

    // A customer can't, and a rider can't for a delivery they don't hold.
    const c = await newCustomer();
    expect((await send(c.token, so, key())).status).toBe(403);
    const other = await readyForPickup("cod");
    expect((await send(rider, other.so, key())).status).toBe(404);
  });
});
