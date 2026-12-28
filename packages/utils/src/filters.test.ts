import { describe, expect, it } from "vitest";
import { parseRupees, priceRangeLabel } from "./money";
import { specLabel } from "./spec-labels";

describe("price filter input", () => {
  it("reads whole and decimal rupees as paise", () => {
    expect(parseRupees("500")).toBe(50_000);
    expect(parseRupees(" ₹1,200 ")).toBe(120_000);
    expect(parseRupees("99.5")).toBe(9_950);
    expect(parseRupees("12.")).toBe(1_200);
  });
  it("ignores empty, zero and non-numbers", () => {
    for (const v of [
      "",
      "  ",
      null,
      undefined,
      "0",
      "0.00",
      "abc",
      "-5",
      "1e3",
      "12.345",
      "1234567890",
    ])
      expect(parseRupees(v)).toBeUndefined();
  });
  it("labels a range the way the chips show it", () => {
    expect(priceRangeLabel(20_000, 50_000)).toBe("₹200 – ₹500");
    expect(priceRangeLabel(20_000)).toBe("Over ₹200");
    expect(priceRangeLabel(undefined, 50_000)).toBe("Under ₹500");
    expect(priceRangeLabel()).toBeNull();
  });
});

describe("specLabel", () => {
  it("names known Legal Metrology keys in plain words", () => {
    expect(specLabel("bestBefore")).toBe("Best before");
    expect(specLabel("net_quantity")).toBe("Net quantity");
    expect(specLabel("NetQuantity")).toBe("Net quantity");
    expect(specLabel("consumer-care")).toBe("Consumer care");
    expect(specLabel("packer")).toBe("Packed by");
    expect(specLabel("manufacturer")).toBe("Manufacturer");
  });
  it("sentence-cases unknown keys and keeps acronyms", () => {
    expect(specLabel("screenSize")).toBe("Screen size");
    expect(specLabel("usb_ports")).toBe("USB ports");
    expect(specLabel("battery-life")).toBe("Battery life");
  });
});

describe("uniqueSpecs", () => {
  it("keeps one row when a label and value repeat, and both when the values differ", async () => {
    const { uniqueSpecs } = await import("./spec-labels");
    expect(uniqueSpecs([["Net quantity", "5 kg"], ["Brand", "NEIKart"], ["Net quantity", "5 KG "]])).toEqual([["Net quantity", "5 kg"], ["Brand", "NEIKart"]]);
    expect(uniqueSpecs([["Net quantity", "5 kg"], ["Net quantity", "4.8 kg"]])).toHaveLength(2);
  });
});
