import { describe, expect, it } from "vitest";
import { packingSlipText, slipCodFee, type SlipForText } from "./slip";

const slip: SlipForText = {
  orderNo: "TB-261221-GQ37",
  subOrderNo: "TB-261221-GQ37-1",
  placedAt: "2026-12-21T06:00:00Z",
  paymentMethod: "cod",
  codAmountPaise: 52_900,
  totalPaise: 50_900,
  promisedBy: null,
  shop: { name: "Lamka Weaves", phone: "+919800000101" },
  deliverTo: {
    name: "Mary",
    phone: "+919876543210",
    address: "House 4, New Lamka",
    landmark: "Near the church",
  },
  items: [
    {
      title: "Kuki shawl",
      variantLabel: "Red",
      sku: "KS-RED",
      qty: 1,
      lineTotalPaise: 49_900,
      conditionLabel: null,
    },
  ],
};

describe("packing slip text", () => {
  it("has the order, address, items and what to collect", () => {
    const t = packingSlipText(slip);
    expect(t).toContain("*Packing slip TB-261221-GQ37-1*");
    expect(t).toContain("Near the church");
    expect(t).toContain("1 × Kuki shawl (Red)");
    expect(t).toContain("Collect ₹529 in cash");
    expect(slipCodFee(slip)).toBe(2_000);
  });

  it("says nothing to collect for a paid order and marks second-hand items", () => {
    const t = packingSlipText({
      ...slip,
      paymentMethod: "online",
      items: [{ ...slip.items[0]!, conditionLabel: "Like new" }],
    });
    expect(t).toContain("Paid online. Nothing to collect.");
    expect(t).toContain("Second hand, Like new");
    expect(slipCodFee({ ...slip, paymentMethod: "online" })).toBe(0);
  });
});
