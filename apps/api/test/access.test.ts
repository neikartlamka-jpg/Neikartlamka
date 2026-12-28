import { beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { expectError, newCustomer, ok, q, RIDER_PHONE, rpc, shop, signIn, type Customer } from "./helpers";
import { procedurePaths } from "./procedures";
import { isPublic, isRiderOnly, isSellerOnly, SAMPLE_INPUT } from "./samples";

const ALL = procedurePaths();
const PRIVATE = ALL.filter((p) => !isPublic(p));
const input = (p: string) => SAMPLE_INPUT[p] ?? {};
const needsSample = (p: string, r: { status: number; message: string | null }) =>
  r.status === 400 && !(p in SAMPLE_INPUT) ? `Add a valid sample input for "${p}" to test/samples.ts (got: ${r.message})` : `${p}`;

describe("router coverage", () => {
  it("finds the procedures", () => {
    expect(ALL.length).toBeGreaterThanOrEqual(36);
    for (const p of ["account.updateName", "checkout.place", "checkout.confirmPayment", "checkout.simulatePayment", "orders.get", "seller.orderAction", "rider.deliver"]) {
      expect(PRIVATE).toContain(p);
    }
  });
});

describe("guests", () => {
  it.each(PRIVATE)("%s answers 401 without a session", async (p) => {
    const r = await rpc(p, input(p));
    expect({ status: r.status, code: r.code }, needsSample(p, r)).toEqual({ status: 401, code: "UNAUTHORIZED" });
  });

  it.each(PRIVATE)("%s answers 401 for a made-up bearer token", async (p) => {
    const r = await rpc(p, input(p), "not-a-real-session-token");
    expect({ status: r.status, code: r.code }, needsSample(p, r)).toEqual({ status: 401, code: "UNAUTHORIZED" });
  });

  it.each(ALL.filter((p) => !PRIVATE.includes(p)))("%s (public) does not fail for a guest with a server error", async (p) => {
    const r = await rpc(p, input(p));
    expect(r.status, `${p}: ${r.message}`).toBeLessThan(500);
    expect(r.status).not.toBe(401);
  });

  it("account.me answers null for a guest, not someone's profile", async () => {
    expect(await ok("account.me")).toBeNull();
  });

  it("photo upload needs a session", async () => {
    const r = await app.request("/upload/image", { method: "POST", body: new FormData() });
    expect(r.status).toBe(401);
  });
});

describe("roles", () => {
  let customer: Customer;
  let sellerToken: string;
  let riderToken: string;
  const SELLER = ALL.filter(isSellerOnly);
  const RIDER = ALL.filter(isRiderOnly);

  beforeAll(async () => {
    customer = await newCustomer();
    sellerToken = (await shop(108)).token;
    riderToken = await signIn(RIDER_PHONE);
  });

  it("there are seller and rider procedures to check", () => {
    expect(SELLER.length).toBeGreaterThanOrEqual(10);
    expect(RIDER.length).toBeGreaterThanOrEqual(4);
  });

  it.each([...SELLER, ...RIDER])("a customer cannot call %s (403)", async (p) => {
    const r = await rpc(p, input(p), customer.token);
    expect({ status: r.status, code: r.code }, needsSample(p, r)).toEqual({ status: 403, code: "FORBIDDEN" });
  });

  it.each(RIDER)("a seller cannot call %s (403)", async (p) => {
    expectError(await rpc(p, input(p), sellerToken), "FORBIDDEN");
  });

  it.each(SELLER)("a rider cannot call %s (403)", async (p) => {
    expectError(await rpc(p, input(p), riderToken), "FORBIDDEN");
  });

  it("a customer cannot upload product photos", async () => {
    const r = await app.request("/upload/image", { method: "POST", headers: { authorization: `Bearer ${customer.token}` }, body: new FormData() });
    expect(r.status).toBe(403);
  });

  it("the right role gets in: seller.home for a seller, rider.jobs for a rider, orders.list for a customer", async () => {
    expect((await rpc("seller.home", {}, sellerToken)).status).toBe(200);
    expect((await rpc("rider.jobs", {}, riderToken)).status).toBe(200);
    expect(await ok("orders.list", {}, customer.token)).toEqual([]);
  });

  it("a suspended shop is locked out of every seller procedure", async () => {
    const s = await shop(108);
    await q(`update sellers set status = 'suspended' where id = $1`, [s.sellerId]);
    try {
      for (const p of SELLER) expectError(await rpc(p, input(p), s.token), "FORBIDDEN");
    } finally {
      await q(`update sellers set status = 'active' where id = $1`, [s.sellerId]);
    }
    expect((await rpc("seller.home", {}, s.token)).status).toBe(200);
  });

  it("a blocked account is refused on customer procedures", async () => {
    const blocked = await newCustomer();
    await q(`update users set banned = true where id = $1`, [blocked.userId]);
    for (const p of ["orders.list", "account.addresses", "checkout.place", "account.updateName"]) {
      const r = await rpc(p, input(p), blocked.token);
      expect([401, 403], `${p} → ${r.status}`).toContain(r.status);
    }
    expect(await ok("account.me", {}, blocked.token)).toBeNull();
  });
});

describe("sign-in", () => {
  it("rejects a wrong OTP", async () => {
    const phone = "+917000000001";
    const headers = { "content-type": "application/json", origin: "http://localhost:3000", "x-forwarded-for": "10.251.0.1" };
    const sent = await app.request("/api/auth/phone-number/send-otp", { method: "POST", headers, body: JSON.stringify({ phoneNumber: phone }) });
    expect(sent.status).toBe(200);
    const r = await app.request("/api/auth/phone-number/verify", { method: "POST", headers, body: JSON.stringify({ phoneNumber: phone, code: "000000" }) });
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(await q(`select 1 from users where phone_number = $1`, [phone])).toEqual([]);
  });

  it("rejects a phone number that is not an Indian mobile in +91 form", async () => {
    const headers = { "content-type": "application/json", origin: "http://localhost:3000", "x-forwarded-for": "10.251.0.2" };
    for (const phoneNumber of ["9876543210", "+15551234567", "+91123456789"]) {
      const r = await app.request("/api/auth/phone-number/send-otp", { method: "POST", headers: { ...headers, "x-forwarded-for": `10.251.1.${phoneNumber.length}` }, body: JSON.stringify({ phoneNumber }) });
      expect(r.status, phoneNumber).toBeGreaterThanOrEqual(400);
    }
  });

  it("limits OTP requests to 3 a minute from one address", async () => {
    const headers = { "content-type": "application/json", origin: "http://localhost:3000", "x-forwarded-for": "10.252.0.9" };
    const statuses: number[] = [];
    // A different number each time, so only the per-address limit applies (one number gets one code per 30 s).
    for (let i = 0; i < 5; i++) {
      const r = await app.request("/api/auth/phone-number/send-otp", { method: "POST", headers, body: JSON.stringify({ phoneNumber: `+91700000001${i}` }) });
      statuses.push(r.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });
});
