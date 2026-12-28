import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { distanceM, paymentMethodLabel, routeOrder, type GeoPoint, type RouteStop } from "./index";

/** Points around Lamka town (about 100 m per 0.001°). */
const at = (dLat: number, dLng = 0): GeoPoint => ({ lat: 24.3333 + dLat, lng: 93.6833 + dLng });

interface Job extends RouteStop {
  id: string;
}
const job = (
  id: string,
  phase: Job["phase"],
  placeKey: string,
  point: GeoPoint | null,
  promisedBy: string | null = null,
): Job => ({
  id,
  phase,
  placeKey,
  point,
  promisedBy,
});
const ids = (jobs: Job[]) => jobs.map((j) => j.id);

describe("rider route order (R1)", () => {
  it("measures distance in metres", () => {
    expect(distanceM(at(0), at(0))).toBe(0);
    // 0.01° of latitude is about 1.11 km anywhere.
    expect(Math.round(distanceM(at(0), at(0.01)))).toBeGreaterThan(1100);
    expect(Math.round(distanceM(at(0), at(0.01)))).toBeLessThan(1120);
  });

  it("puts every pickup before every drop, even when a drop is closer", () => {
    const route = routeOrder(
      [
        job("drop-near", "drop", "c1", at(0.001)),
        job("pickup-far", "pickup", "shop:A", at(0.02)),
        job("drop-far", "drop", "c2", at(0.03)),
      ],
      at(0),
    );
    expect(ids(route)).toEqual(["pickup-far", "drop-far", "drop-near"]);
  });

  it("groups pickups at one shop and goes nearest-next from the previous stop", () => {
    const route = routeOrder(
      [
        job("a1", "pickup", "shop:A", at(0.03)),
        job("b1", "pickup", "shop:B", at(0.01)),
        job("c1", "pickup", "shop:C", at(0.02)),
        job("a2", "pickup", "shop:A", at(0.03)),
        // Drops: measured from the last shop (A, at +0.03).
        job("d-near-A", "drop", "x1", at(0.028)),
        job("d-start", "drop", "x2", at(0.001)),
        job("d-mid", "drop", "x3", at(0.015)),
      ],
      at(0),
    );
    expect(ids(route)).toEqual(["b1", "c1", "a1", "a2", "d-near-A", "d-mid", "d-start"]);
  });

  it("without a known start, begins with the earliest promise, then goes nearest-next", () => {
    const route = routeOrder([
      job("ordinary", "pickup", "shop:A", at(0.001)),
      job("express", "pickup", "shop:B", at(0.05), "2026-12-25T10:30:00.000Z"),
      job("near-express", "pickup", "shop:C", at(0.049)),
    ]);
    expect(ids(route)).toEqual(["express", "near-express", "ordinary"]);
  });

  it("falls back to the promised time for stops without a map point, after the located ones", () => {
    const route = routeOrder(
      [
        job("no-point-late", "drop", "n1", null, "2026-12-25T12:00:00.000Z"),
        job("located", "drop", "x1", at(0.01)),
        job("no-point-soon", "drop", "n2", { lat: 0, lng: 0 }, "2026-12-25T11:00:00.000Z"),
        job("no-point-none", "drop", "n3", null),
      ],
      at(0),
    );
    expect(ids(route)).toEqual(["located", "no-point-soon", "no-point-late", "no-point-none"]);
  });

  it("keeps two parcels for the same customer address together", () => {
    const home = at(0.02);
    const route = routeOrder(
      [
        job("first", "drop", "pt:home", home),
        job("other", "drop", "pt:other", at(0.021, 0.001)),
        job("second", "drop", "pt:home", home),
      ],
      at(0),
    );
    expect(ids(route)).toEqual(["first", "second", "other"]);
  });

  it("is a permutation with pickups first, whatever the input", () => {
    const point = fc.option(
      fc.record({
        lat: fc.double({ min: 24.2, max: 24.4, noNaN: true }),
        lng: fc.double({ min: 93.6, max: 93.8, noNaN: true }),
      }),
      { nil: null },
    );
    const stop = fc.record({
      id: fc.uuid(),
      phase: fc.constantFrom("pickup" as const, "drop" as const),
      placeKey: fc.constantFrom("shop:A", "shop:B", "pt:1", "pt:2", "pt:3"),
      point,
      promisedBy: fc.option(
        fc.constantFrom("2026-12-25T10:00:00.000Z", "2026-12-25T11:00:00.000Z"),
        { nil: null },
      ),
    });
    fc.assert(
      fc.property(
        fc.array(stop, { maxLength: 12 }),
        fc.option(point, { nil: null }),
        (stops, start) => {
          const route = routeOrder(stops, start ?? null);
          expect([...route].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
            [...stops].sort((a, b) => a.id.localeCompare(b.id)),
          );
          const firstDrop = route.findIndex((s) => s.phase === "drop");
          if (firstDrop >= 0)
            expect(route.slice(firstDrop).every((s) => s.phase === "drop")).toBe(true);
        },
      ),
    );
  });
});

describe("payment method label (AD1)", () => {
  it("names COD and the online method the gateway reported", () => {
    expect(paymentMethodLabel("cod")).toBe("Cash on delivery (COD)");
    expect(paymentMethodLabel("online", "upi")).toBe("UPI");
    expect(paymentMethodLabel("online", "credit_card")).toBe("Card");
    expect(paymentMethodLabel("online", "net_banking")).toBe("Net banking");
    expect(paymentMethodLabel("online", null)).toBe("Online");
    expect(paymentMethodLabel("online", "something_new")).toBe("Online");
  });
});
