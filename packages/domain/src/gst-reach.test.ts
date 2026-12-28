import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { gstReach, isInHomeState, needsGstin } from "./index";

describe("sellers without a GSTIN only serve Manipur addresses", () => {
  it("reads the state from the pincode first", () => {
    expect(isInHomeState({ pincode: "795128" })).toBe(true);
    expect(isInHomeState({ pincode: "795 006" })).toBe(true);
    expect(isInHomeState({ pincode: "796001" })).toBe(false); // Aizawl, Mizoram
    expect(isInHomeState({ pincode: "110001" })).toBe(false);
    // The pincode wins over a state field that disagrees.
    expect(isInHomeState({ pincode: "781001", stateCode: "MN" })).toBe(false);
    expect(isInHomeState({ pincode: "795001", stateCode: "AS" })).toBe(true);
  });

  it("falls back to the state when the pincode is missing or unreadable", () => {
    expect(isInHomeState({ stateCode: "MN" })).toBe(true);
    expect(isInHomeState({ pincode: "", stateCode: " mn " })).toBe(true);
    expect(isInHomeState({ pincode: "79", stateCode: "14" })).toBe(true);
    expect(isInHomeState({ stateCode: "Manipur" })).toBe(true);
    expect(isInHomeState({ stateCode: "MZ" })).toBe(false);
  });

  it("knows nothing about a bare map point", () => {
    expect(isInHomeState(null)).toBeNull();
    expect(isInHomeState(undefined)).toBeNull();
    expect(isInHomeState({})).toBeNull();
    expect(isInHomeState({ pincode: "abc", stateCode: "" })).toBeNull();
    expect(needsGstin(null)).toBe(false);
  });

  it("blocks only a shop with no GSTIN sending outside Manipur, with a clear reason", () => {
    const noGst = { name: "Mami's Store", gstin: null };
    const gst = { name: "Lamka Mobiles", gstin: "14ABCDE1234F1Z5" };
    expect(gstReach(noGst, { pincode: "795128" })).toEqual({ ok: true });
    expect(gstReach(noGst, null)).toEqual({ ok: true });
    expect(gstReach(gst, { pincode: "796001" })).toEqual({ ok: true });
    const blocked = gstReach(noGst, { pincode: "796001" });
    expect(blocked.ok).toBe(false);
    expect(!blocked.ok && blocked.reason).toBe(
      "Mami's Store only delivers within Manipur, so it can't send to this address.",
    );
    // A blank GSTIN is no GSTIN.
    expect(gstReach({ name: "X", gstin: "  " }, { stateCode: "AS" }).ok).toBe(false);
  });

  it("any 795xxx pincode is home; any other 6-digit pincode needs a GSTIN", () => {
    fc.assert(
      fc.property(fc.integer({ min: 100000, max: 999999 }), (n) => {
        const pincode = String(n);
        expect(needsGstin({ pincode })).toBe(!pincode.startsWith("795"));
        expect(gstReach({ name: "S", gstin: null }, { pincode }).ok).toBe(
          pincode.startsWith("795"),
        );
      }),
    );
  });
});
