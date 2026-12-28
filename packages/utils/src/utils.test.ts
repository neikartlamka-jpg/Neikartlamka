import { describe, expect, it } from "vitest";
import { applyBps, discountPercent, formatINR, spokenPrice } from "./money";
import { maskPhone, normalizeIndianMobile } from "./phone";
import { financialYear } from "./date";
import { orderNumber, slugify } from "./text";

describe("money", () => {
  it("formats with Indian grouping", () => {
    expect(formatINR(12_499_900)).toBe("₹1,24,999");
    expect(formatINR(34_050)).toBe("₹340.50");
  });
  it("applies basis points with half-up rounding", () => {
    expect(applyBps(100_000, 1_000)).toBe(10_000);
    expect(applyBps(333, 50)).toBe(2);
  });
  it("never overstates a discount", () => {
    expect(discountPercent(40_000, 34_000)).toBe(15);
    expect(discountPercent(39_900, 29_900)).toBe(25);
    expect(discountPercent(100, 200)).toBe(0);
  });
  it("reads prices for screen readers", () => {
    expect(spokenPrice(34_000, 40_000)).toBe("₹340, was ₹400");
  });
});

describe("phone", () => {
  it("normalises Indian mobiles", () => {
    expect(normalizeIndianMobile("98765 43210")).toBe("+919876543210");
    expect(normalizeIndianMobile("+91-98765-43210")).toBe("+919876543210");
    expect(normalizeIndianMobile("09876543210")).toBe("+919876543210");
    expect(normalizeIndianMobile("12345 67890")).toBeNull();
  });
  it("masks", () => expect(maskPhone("+919876543210")).toBe("+91 ••••• •3210"));
});

describe("dates and text", () => {
  it("computes the Indian financial year", () => {
    expect(financialYear(new Date("2026-12-17T10:00:00Z"))).toBe("2026-27");
    expect(financialYear(new Date("2027-03-31T10:00:00Z"))).toBe("2026-27");
    expect(financialYear(new Date("2027-04-01T10:00:00Z"))).toBe("2027-28");
  });
  it("slugifies", () => expect(slugify("Kuki Puan & Shawls!")).toBe("kuki-puan-and-shawls"));
  it("makes readable order numbers", () => {
    expect(orderNumber(new Date("2026-12-17T06:00:00Z"), () => 0)).toBe("TB-261217-2222");
  });
});
