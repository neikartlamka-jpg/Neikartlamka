import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Quote } from "@toumun/contracts";
import { COUPON_GUESS, COUPON_GUESS_MESSAGE, resetCouponGuardForTests } from "../src/lib/coupon-guard";
import { expectError, idemKey, newCustomer, newPhone, ok, q, rpc, shop, type Customer } from "./helpers";

// Coupon limits that can't be dodged: per-device codes need a device id, per-phone limits count the buyer's
// verified phone as well as the delivery phone, and first-order codes go by the verified phone too.

const DEVICE_MESSAGE = "This code needs the NEIKart app or website to check it. Update the app and try again.";

async function coupon(limits: { perPhone?: number; perDevice?: number; firstOrder?: boolean }): Promise<string> {
  const code = `HARD${randomBytes(3).toString("hex").toUpperCase()}`;
  await q(
    `insert into coupons (code, title, type, value, min_order_paise, funded_by, limit_per_user, limit_per_phone, limit_per_device, first_order_only)
     values ($1, 'Hardening test', 'flat', 1000, 0, 'platform', 5, $2, $3, $4)`,
    [code, limits.perPhone ?? null, limits.perDevice ?? null, limits.firstOrder ?? false],
  );
  return code;
}

async function lines() {
  const s = await shop(104);
  const v = s.variants.find((x) => x.onHand - x.reserved >= 5) ?? s.variants[0]!;
  return [{ variantId: v.id, qty: 1 }];
}

const quote = async (c: Customer, couponCode: string, deviceId?: string) =>
  ok<Quote>(
    "checkout.quote",
    { lines: await lines(), paymentMethod: "cod", addressId: c.addressId, couponCode, ...(deviceId ? { deviceId } : {}) },
    c.token,
  );

const placeWith = async (c: Customer, couponCode: string, deviceId?: string) =>
  rpc(
    "checkout.place",
    {
      lines: await lines(),
      paymentMethod: "cod",
      addressId: c.addressId,
      couponCode,
      idempotencyKey: idemKey(),
      ...(deviceId ? { deviceId } : {}),
    },
    c.token,
  );

const device = () => randomBytes(16).toString("hex");

/** Points the customer's saved address at another phone number (the person the parcel is for). */
const deliverTo = (c: Customer, phone: string) => q(`update addresses set phone = $2 where id = $1`, [c.addressId, phone]);

describe("per-device codes need a device id", () => {
  it("are refused with a clear message without one, and work with one (body or x-device-id header)", async () => {
    const code = await coupon({ perDevice: 1 });
    const c = await newCustomer();
    expect(await quote(c, code)).toMatchObject({ couponCode: null, couponMessage: DEVICE_MESSAGE });
    const refused = await placeWith(c, code);
    expectError(refused, "CONFLICT");
    expect(refused.message).toContain("needs the NEIKart app or website");

    expect(await quote(c, code, device())).toMatchObject({ couponCode: code, couponMessage: null });
    const d = device();
    expect((await placeWith(c, code, d)).status).toBe(200);
    // The same device again: used up for it.
    expect((await quote(c, code, d)).couponMessage).toBe("This code has already been used on this device.");
    // Codes without a device limit don't need one.
    expect(await quote(c, await coupon({}))).toMatchObject({ couponMessage: null });
  });
});

describe("per-phone limits count the verified phone and the delivery phone", () => {
  it("an account can't reuse a code by sending to other numbers", async () => {
    const code = await coupon({ perPhone: 1 });
    const a = await newCustomer();
    await deliverTo(a, newPhone());
    expect((await placeWith(a, code, device())).status).toBe(200);
    // Same account, a new delivery number: its verified phone has used the code.
    await deliverTo(a, newPhone());
    expect((await quote(a, code, device())).couponMessage).toBe("This code has already been used with this phone number.");
  });

  it("another account can't reuse it by delivering to the first account's verified number", async () => {
    const code = await coupon({ perPhone: 1 });
    const a = await newCustomer();
    await deliverTo(a, newPhone());
    expect((await placeWith(a, code, device())).status).toBe(200);
    const b = await newCustomer();
    await deliverTo(b, a.phone);
    expect((await quote(b, code, device())).couponMessage).toBe("This code has already been used with this phone number.");
    // …while a third person with their own numbers still can.
    expect((await quote(await newCustomer(), code, device())).couponMessage).toBeNull();
  });
});

describe("first-order codes go by the verified phone too", () => {
  it("an earlier order to this number by another account means it isn't a first order", async () => {
    const code = await coupon({ firstOrder: true });
    const fresh = await newCustomer();
    expect((await quote(fresh, code, device())).couponMessage).toBeNull();

    // Someone ordered to this number before from another account (say, an old account since deleted).
    const old = await newCustomer();
    await deliverTo(old, fresh.phone);
    expect((await placeWith(old, (await coupon({})), device())).status).toBe(200);
    expect((await quote(fresh, code, device())).couponMessage).toBe("This code is for your first order only.");

    // A failed online payment doesn't count as an order.
    const other = await newCustomer();
    const someone = await newCustomer();
    await deliverTo(someone, other.phone);
    const r = await rpc<{ orderId: string }>(
      "checkout.place",
      { lines: await lines(), paymentMethod: "online", addressId: someone.addressId, idempotencyKey: idemKey() },
      someone.token,
    );
    expect(r.status).toBe(200);
    await q(`update orders set payment_status = 'failed' where id = $1`, [r.body.orderId]);
    expect((await quote(other, code, device())).couponMessage).toBeNull();
  });
});

describe("coupon code guessing", () => {
  it("after 10 wrong codes in 15 minutes, no code is looked up (not even a real one) for that person only", async () => {
    await resetCouponGuardForTests();
    const real = await coupon({});
    const guesser = await newCustomer();
    for (let i = 0; i < COUPON_GUESS.maxMisses; i++) {
      const r = await quote(guesser, `NOPE${i}${randomBytes(2).toString("hex").toUpperCase()}`);
      expect(r.problems.join(" ")).toContain("isn't a valid code");
    }
    // Now even the real code is ignored, with a plain message (and the cart still prices).
    const blocked = await quote(guesser, real);
    expect(blocked.couponCode).toBeNull();
    expect(blocked.couponDiscountPaise).toBe(0);
    expect(blocked.problems).toContain(COUPON_GUESS_MESSAGE);
    expect(blocked.totalPaise).toBeGreaterThan(0);
    // Somebody else is not affected.
    const other = await newCustomer();
    expect((await quote(other, real)).couponCode).toBe(real);
    await resetCouponGuardForTests();
    expect((await quote(guesser, real)).couponCode).toBe(real);
  });
});
