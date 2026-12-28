import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RiderJob } from "@toumun/contracts";
import { deliveryOtp } from "../src/modules/orders/service";
import {
  expectBooksAndStockConsistent,
  newCustomer,
  ok,
  place,
  q,
  shop,
  type Shop,
} from "./helpers";

/**
 * R1: a rider's own jobs come in route order: every pickup before every drop, pickups at one shop together,
 * then nearest next. R2: the end-of-day summary lists today's cash (Asia/Kolkata) by order with the total.
 */

interface Jobs {
  mine: RiderJob[];
  cashInHandPaise: number;
  cashToday: {
    items: {
      sellerOrderId: string;
      subOrderNo: string;
      amountPaise: number;
      collectedAt: string;
    }[];
    totalPaise: number;
  };
}

let rider: string;
let s103: Shop;
let s104: Shop;
const line = (s: Shop) => [...s.variants].sort((x, y) => y.available - x.available)[0]!;

/** A one-shop COD order moved by the shop through `actions`. */
async function order(s: Shop, actions: ("accept" | "pack" | "ready")[]) {
  const c = await newCustomer();
  const o = await place(c, [{ variantId: line(s).id, qty: 1 }], "cod");
  const so = o.sellerOrderIds[0]!;
  for (const action of actions) await ok("seller.orderAction", { id: so, action }, s.token);
  return so;
}

beforeAll(async () => {
  // A rider of their own, so jobs other files leave with the shared rider don't mix in.
  const r = await newCustomer();
  await q(`update users set role = 'rider' where id = $1`, [r.userId]);
  rider = r.token;
  await ok("rider.setOnDuty", { onDuty: true, acceptTerms: true, channel: "web" }, rider);
  [s103, s104] = [await shop(103), await shop(104)];
});

afterAll(async () => {
  // This file's own rider goes off duty, so later files' 1-hour and offer checks don't see an extra rider.
  await ok("rider.setOnDuty", { onDuty: false }, rider);
  await expectBooksAndStockConsistent();
});

describe("rider route order and day cash (R1, R2)", () => {
  it("lists pickups first, grouped by shop, then drops, each with its next stop", async () => {
    const a = await order(s103, ["accept"]);
    const d = await order(s104, ["accept", "pack"]);
    const c = await order(s103, ["accept", "pack", "ready"]);
    const b = await order(s104, ["accept", "pack", "ready"]);
    for (const so of [a, d, c, b]) await ok("rider.claim", { sellerOrderId: so }, rider);
    await ok("rider.pickup", { sellerOrderId: b }, rider);

    const jobs = await ok<Jobs>("rider.jobs", {}, rider);
    expect(jobs.mine.map((j) => j.sellerOrderId)).toEqual([a, c, d, b]);
    expect(jobs.mine.map((j) => j.nextStop)).toEqual(["pickup", "pickup", "pickup", "drop"]);
    expect(jobs.mine[0]!.pickup.name).toBe(s103.name);
    expect(jobs.mine[2]!.pickup.name).toBe(s104.name);
  });

  it("sums today's cash by order (Asia/Kolkata) and leaves earlier days out of the summary", async () => {
    const before = await ok<Jobs>("rider.jobs", {}, rider);
    const out = before.mine.find((j) => j.nextStop === "drop")!;
    await ok(
      "rider.deliver",
      {
        sellerOrderId: out.sellerOrderId,
        otp: deliveryOtp(out.sellerOrderId),
        cashCollected: true,
      },
      rider,
    );

    // A second delivery whose cash was taken yesterday.
    const y = await order(s103, ["accept", "pack", "ready"]);
    await ok("rider.pickup", { sellerOrderId: y }, rider);
    await ok(
      "rider.deliver",
      { sellerOrderId: y, otp: deliveryOtp(y), cashCollected: true },
      rider,
    );
    await q(
      `update cod_collections set collected_at = now() - interval '1 day' where seller_order_id = $1`,
      [y],
    );

    const jobs = await ok<Jobs>("rider.jobs", {}, rider);
    const [cash] = await q<{ amount_paise: string }>(
      `select amount_paise from cod_collections where seller_order_id = $1`,
      [out.sellerOrderId],
    );
    expect(jobs.cashToday.items).toHaveLength(1);
    expect(jobs.cashToday.items[0]).toMatchObject({
      sellerOrderId: out.sellerOrderId,
      subOrderNo: out.subOrderNo,
      amountPaise: Number(cash!.amount_paise),
    });
    expect(Date.now() - Date.parse(jobs.cashToday.items[0]!.collectedAt)).toBeLessThan(60_000);
    expect(jobs.cashToday.totalPaise).toBe(Number(cash!.amount_paise));
    // Cash in hand still counts everything not handed over yet (the deposit step is Phase 2).
    expect(jobs.cashInHandPaise).toBeGreaterThan(jobs.cashToday.totalPaise);
    // Delivered jobs leave the route.
    expect(jobs.mine.some((j) => j.sellerOrderId === out.sellerOrderId)).toBe(false);
  });
});

// phase3plan.md section 10: a job nobody has taken shows the drop locality only.
describe("rider job offers before and after taking the job", () => {
  it("an offered job shows the customer's locality and a rough point only; taking it reveals name, phone and address", async () => {
    const so = await order(s103, ["accept"]);
    const jobs = await ok<{ available: RiderJob[] }>("rider.jobs", {}, rider);
    const offer = jobs.available.find((j) => j.sellerOrderId === so)!;
    expect(offer).toBeDefined();
    expect(offer.drop).toMatchObject({ name: "", phone: "", address: "New Lamka" });
    const decimals = (n: number) => (String(n).split(".")[1] ?? "").length;
    expect(decimals(offer.drop.point.lng)).toBeLessThanOrEqual(2);
    expect(decimals(offer.drop.point.lat)).toBeLessThanOrEqual(2);
    expect(JSON.stringify(offer)).not.toMatch(/Test Lane|church|Test Customer/);
    expect(JSON.stringify(offer.drop)).not.toMatch(/\+91\d{10}/);
    // The shop's side is a business address and stays visible.
    expect(offer.pickup.name).toBe(s103.name);

    await ok("rider.claim", { sellerOrderId: so }, rider);
    const after = await ok<{ mine: RiderJob[] }>("rider.jobs", {}, rider);
    const mine = after.mine.find((j) => j.sellerOrderId === so)!;
    expect(mine.drop.name).toBe("Test Customer");
    expect(mine.drop.phone).toMatch(/^\+91\d{10}$/);
    expect(mine.drop.address).toContain("House 1, Test Lane");
  });
});
