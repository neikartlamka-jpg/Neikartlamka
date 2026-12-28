import { afterEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import {
  RATE_LIMITS,
  rateClassOf,
  takeRateLimit,
  useRateLimitForTests,
} from "../src/lib/rate-limit";
import { expectError, newCustomer, ORIGIN, rpc } from "./helpers";
import { procedurePaths } from "./procedures";

/** Small limits so the test doesn't make hundreds of calls. */
const SMALL = {
  perProcedure: {
    read: { user: 3, ip: 3 },
    write: { user: 2, ip: 2 },
    sensitive: { user: 1, ip: 1 },
  },
  total: { user: 20, ip: 20 },
  serverMultiplier: 2,
};

/** A public read from a given client address. */
const fromIp = (ip: string, path = "catalog/categories") =>
  app.request(`/rpc/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": ip },
    body: JSON.stringify({ json: {} }),
  });

afterEach(() => useRateLimitForTests(null));

describe("rate-limit buckets (gaps P12)", () => {
  it("is off in tests unless a test switches it on", async () => {
    for (let i = 0; i < 5; i++)
      expect(await takeRateLimit({ path: "catalog.home", userId: null, ip: "10.0.0.1" })).toBe(0);
  });

  it("puts every procedure in a class: reads generous, writes tighter, sensitive tightest", () => {
    const paths = procedurePaths();
    expect(paths.length).toBeGreaterThan(100);
    for (const p of paths) expect(["read", "write", "sensitive"]).toContain(rateClassOf(p));
    expect(rateClassOf("catalog.product")).toBe("read");
    expect(rateClassOf("account.payments")).toBe("read");
    expect(rateClassOf("seller.returns")).toBe("read");
    expect(rateClassOf("admin.settings")).toBe("read");
    expect(rateClassOf("account.updateName")).toBe("write");
    expect(rateClassOf("seller.orderAction")).toBe("write");
    expect(rateClassOf("admin.refundDecision")).toBe("write");
    expect(rateClassOf("rider.deliver")).toBe("write");
    expect(rateClassOf("checkout.place")).toBe("sensitive");
    expect(rateClassOf("account.exportData")).toBe("sensitive");
    expect(RATE_LIMITS.perProcedure.read.user).toBeGreaterThan(RATE_LIMITS.perProcedure.write.user);
    expect(RATE_LIMITS.perProcedure.write.user).toBeGreaterThan(
      RATE_LIMITS.perProcedure.sensitive.user,
    );
  });

  it("answers 429 with Retry-After and a plain message once a guest address goes over", async () => {
    useRateLimitForTests({ limits: SMALL });
    for (let i = 0; i < 3; i++) expect((await fromIp("203.0.113.7")).status).toBe(200);
    const res = await fromIp("203.0.113.7");
    expect(res.status).toBe(429);
    const retry = Number(res.headers.get("retry-after"));
    expect(retry).toBeGreaterThanOrEqual(1);
    expect(retry).toBeLessThanOrEqual(60);
    const body = (await res.json()) as {
      json: { code: string; message: string; data: { retryAfter: number } };
    };
    expect(body.json.code).toBe("TOO_MANY_REQUESTS");
    expect(body.json.message).toMatch(/too often/);
    expect(body.json.data.retryAfter).toBe(retry);
    // Another procedure and another address have their own buckets.
    expect((await fromIp("203.0.113.7", "location/localities")).status).toBe(200);
    expect((await fromIp("203.0.113.8")).status).toBe(200);
  });

  it("counts a signed-in person by their account, whatever address they come from", async () => {
    const c = await newCustomer();
    useRateLimitForTests({ limits: SMALL });
    // Writes are tighter than reads: two a minute here.
    expect((await rpc("account.updateName", { name: "Lalmuan One" }, c.token)).status).toBe(200);
    expect((await rpc("account.updateName", { name: "Lalmuan Two" }, c.token)).status).toBe(200);
    expectError(
      await rpc("account.updateName", { name: "Lalmuan Three" }, c.token),
      "TOO_MANY_REQUESTS",
    );
    // Reads still go through, and another person is unaffected.
    expect((await rpc("account.me", {}, c.token)).status).toBe(200);
    const other = await newCustomer();
    expect((await rpc("account.updateName", { name: "Someone Else" }, other.token)).status).toBe(
      200,
    );
  });

  it("caps the total across procedures, and gives server-side callers without an address a larger shared bucket", async () => {
    useRateLimitForTests({ limits: { ...SMALL, total: { user: 4, ip: 4 } } });
    for (const p of ["catalog/categories", "location/localities", "catalog/brands"])
      expect((await fromIp("198.51.100.9", p)).status).toBe(200);
    expect((await fromIp("198.51.100.9", "catalog/home")).status).toBeLessThan(429);
    expect((await fromIp("198.51.100.9", "catalog/stores")).status).toBe(429);

    // No client address (the websites' server rendering): 3 × 2 calls to one read.
    for (let i = 0; i < 6; i++)
      expect(await takeRateLimit({ path: "catalog.home", userId: null, ip: null })).toBe(0);
    expect(await takeRateLimit({ path: "catalog.home", userId: null, ip: null })).toBeGreaterThan(
      0,
    );
  });
});
