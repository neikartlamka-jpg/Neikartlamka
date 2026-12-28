import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compareVersions, evaluateFlag, flagBucket, mustUpdate, type FlagRule } from "./flags";

const base: FlagRule = {
  key: "new_checkout",
  enabled: true,
  roles: [],
  localities: [],
  platforms: [],
  minAppVersion: null,
  percentage: null,
};

describe("evaluateFlag", () => {
  it("is off when switched off, whatever else matches", () => {
    expect(evaluateFlag({ ...base, enabled: false }, { id: "u1" })).toBe(false);
    expect(evaluateFlag(base, {})).toBe(true);
  });

  it("roles: any of the listed roles; guests count as 'guest'", () => {
    const f = { ...base, roles: ["seller", "admin"] };
    expect(evaluateFlag(f, { roles: "customer,seller" })).toBe(true);
    expect(evaluateFlag(f, { roles: ["customer"] })).toBe(false);
    expect(evaluateFlag(f, {})).toBe(false);
    expect(evaluateFlag({ ...base, roles: ["guest"] }, {})).toBe(true);
  });

  it("locality: case-insensitive match, missing locality fails", () => {
    const f = { ...base, localities: ["New Lamka"] };
    expect(evaluateFlag(f, { locality: "new lamka" })).toBe(true);
    expect(evaluateFlag(f, { locality: "Tuibong" })).toBe(false);
    expect(evaluateFlag(f, {})).toBe(false);
  });

  it("platform and minimum app version (web ignores the version)", () => {
    const f = { ...base, platforms: ["ios", "android"], minAppVersion: "1.4.0" };
    expect(evaluateFlag(f, { platform: "ios", appVersion: "1.4.0" })).toBe(true);
    expect(evaluateFlag(f, { platform: "android", appVersion: "1.10.0" })).toBe(true);
    expect(evaluateFlag(f, { platform: "android", appVersion: "1.3.9" })).toBe(false);
    expect(evaluateFlag(f, { platform: "ios" })).toBe(false);
    expect(evaluateFlag(f, { platform: "web" })).toBe(false);
    expect(evaluateFlag({ ...base, minAppVersion: "2.0.0" }, { platform: "web" })).toBe(true);
  });

  it("percentage: deterministic, 0 is nobody, 100 is everybody, no id → off below 100", () => {
    expect(evaluateFlag({ ...base, percentage: 0 }, { id: "u1" })).toBe(false);
    expect(evaluateFlag({ ...base, percentage: 100 }, {})).toBe(true);
    expect(evaluateFlag({ ...base, percentage: 50 }, {})).toBe(false);
    const f = { ...base, percentage: 30 };
    expect(evaluateFlag(f, { id: "user-42" })).toBe(evaluateFlag(f, { id: "user-42" }));
  });

  it("percentage: roughly the share asked for, and raising it never switches anyone off", () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `user-${i}`);
    const on = (p: number) => new Set(ids.filter((id) => evaluateFlag({ ...base, percentage: p }, { id })));
    const ten = on(10);
    const twenty = on(20);
    expect(ten.size / ids.length).toBeGreaterThan(0.07);
    expect(ten.size / ids.length).toBeLessThan(0.13);
    for (const id of ten) expect(twenty.has(id)).toBe(true);
  });

  it("buckets are 0–99 for any id (property)", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (k, id) => {
        const b = flagBucket(k, id);
        return Number.isInteger(b) && b >= 0 && b < 100;
      }),
    );
  });
});

describe("versions", () => {
  it("compares numerically", () => {
    expect(compareVersions("1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
    expect(compareVersions("1.2.0-beta", "1.2.0")).toBe(0);
    expect(compareVersions("x", "1")).toBeNull();
  });
  it("mustUpdate only below the minimum", () => {
    expect(mustUpdate("1.0.0", "1.0.1")).toBe(true);
    expect(mustUpdate("1.0.1", "1.0.1")).toBe(false);
    expect(mustUpdate("2.0.0", "1.0.1")).toBe(false);
    expect(mustUpdate(null, "1.0.0")).toBe(false);
    expect(mustUpdate("1.0.0", null)).toBe(false);
  });
  it("antisymmetric (property)", () => {
    const v = fc.tuple(fc.nat(50), fc.nat(50), fc.nat(50)).map((p) => p.join("."));
    fc.assert(fc.property(v, v, (a, b) => compareVersions(a, b) === -(compareVersions(b, a) ?? 0) || compareVersions(a, b) === 0));
  });
});
