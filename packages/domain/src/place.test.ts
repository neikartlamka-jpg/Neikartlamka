import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  bareLandmark,
  DEFAULT_PLACE,
  parsePlace,
  placeFromAddress,
  placeFromLocality,
  placePoint,
  sameLocality,
  serializePlace,
} from "./place";

describe("place", () => {
  it("round-trips through its stored form", () => {
    expect(parsePlace(serializePlace(DEFAULT_PLACE))).toEqual(DEFAULT_PLACE);
    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }).filter((s) => s.trim() === s),
        fc.stringMatching(/^[1-9]\d{5}$/),
        // JSON has no -0, so it comes back as 0.
        fc.double({ min: -180, max: 180, noNaN: true }).filter((v) => !Object.is(v, -0)),
        fc.double({ min: -90, max: 90, noNaN: true }).filter((v) => !Object.is(v, -0)),
        (label, pincode, lng, lat) => {
          const p = { label, pincode, lng, lat };
          expect(parsePlace(serializePlace(p))).toEqual(p);
        },
      ),
    );
  });

  it("rejects missing, broken or out-of-range values", () => {
    expect(parsePlace(null)).toBeNull();
    expect(parsePlace(undefined)).toBeNull();
    expect(parsePlace("")).toBeNull();
    expect(parsePlace("{not json")).toBeNull();
    expect(parsePlace("42")).toBeNull();
    expect(parsePlace("null")).toBeNull();
    expect(
      parsePlace(JSON.stringify({ label: "X", pincode: "795006", lng: "93", lat: 24 })),
    ).toBeNull();
    expect(
      parsePlace(JSON.stringify({ label: 1, pincode: "795006", lng: 93, lat: 24 })),
    ).toBeNull();
    expect(
      parsePlace(JSON.stringify({ label: "X", pincode: 795006, lng: 93, lat: 24 })),
    ).toBeNull();
    expect(
      parsePlace(JSON.stringify({ label: "X", pincode: "795006", lng: 200, lat: 24 })),
    ).toBeNull();
    expect(
      parsePlace(JSON.stringify({ label: "X", pincode: "795006", lng: 93, lat: -91 })),
    ).toBeNull();
  });

  it("trims and caps what it reads", () => {
    const long = "A".repeat(100);
    const p = parsePlace(
      JSON.stringify({ label: ` ${long} `, pincode: "7950061", lng: 93, lat: 24 }),
    );
    expect(p?.label).toHaveLength(60);
    expect(p?.pincode).toBe("795006");
  });

  it("sends the pincode and locality only when usable", () => {
    expect(placePoint(DEFAULT_PLACE)).toEqual({
      lng: 93.6911,
      lat: 24.3378,
      pincode: "795006",
      locality: "New Lamka",
    });
    expect(placePoint({ label: "  ", pincode: "0123", lng: 1, lat: 2 })).toEqual({
      lng: 1,
      lat: 2,
    });
  });

  it("builds places from a locality and from an address", () => {
    const loc = { name: " Bungmual ", pincode: "795128", point: { lng: 93.7, lat: 24.3 } };
    expect(placeFromLocality(loc)).toEqual({
      label: "Bungmual",
      pincode: "795128",
      lng: 93.7,
      lat: 24.3,
    });
    expect(placeFromAddress({ locality: "Bungmual", pincode: "795128", point: loc.point })).toEqual(
      placeFromLocality(loc),
    );
  });

  it("matches the current locality by name and pincode", () => {
    expect(sameLocality(DEFAULT_PLACE, { name: "new lamka", pincode: "795006" })).toBe(true);
    expect(sameLocality(DEFAULT_PLACE, { name: "New Lamka", pincode: "795128" })).toBe(false);
    expect(sameLocality(DEFAULT_PLACE, { name: "Bungmual", pincode: "795006" })).toBe(false);
  });
});

describe("bareLandmark", () => {
  it("drops the customer's own 'near' so screens don't say it twice", () => {
    expect(bareLandmark("Near Bungmual community hall")).toBe("Bungmual community hall");
    expect(bareLandmark("nr. the church")).toBe("the church");
    expect(bareLandmark("Nearby school")).toBe("Nearby school");
    expect(bareLandmark("Near")).toBe("Near");
  });
});
