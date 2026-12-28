import { afterAll, describe, expect, it } from "vitest";
import { LAMKA } from "@toumun/db/geo";
import { db } from "../src/db";
import {
  serviceabilityKey,
  storesDeliveringTo,
  useServiceabilityCache,
} from "../src/lib/serviceability";
import { memoryShortStore } from "../src/lib/valkey";
import { q } from "./helpers";

afterAll(async () => {
  await useServiceabilityCache(false);
});

describe("serviceability cache per geohash-6 (P11)", () => {
  it("keys by cell, pincode and locality", () => {
    expect(serviceabilityKey({ ...LAMKA, pincode: "795128", locality: " New Lamka " })).toBe(
      `${serviceabilityKey(LAMKA).split(":")[0]}:795128:new lamka`,
    );
    // ~50 m away: same cell.
    expect(serviceabilityKey({ lng: LAMKA.lng + 0.0004, lat: LAMKA.lat })).toBe(
      serviceabilityKey(LAMKA),
    );
  });

  it("answers from the cache for 5 minutes, and is off without a point", async () => {
    await useServiceabilityCache(true, memoryShortStore());
    expect(await storesDeliveringTo(db, null)).toBeNull();
    const first = await storesDeliveringTo(db, LAMKA);
    expect(first!.length).toBeGreaterThan(0);
    const [s] = await q<{ id: string; delivery_radius_m: number }>(
      `select id, delivery_radius_m from stores where id = $1`,
      [first![0]],
    );
    await q(`update stores set delivery_radius_m = 500 where id = $1`, [s!.id]);
    try {
      expect(await storesDeliveringTo(db, LAMKA)).toEqual(first);
      await useServiceabilityCache(true);
      // A fresh cache sees the change (radius shops only).
      const fresh = await storesDeliveringTo(db, { lng: LAMKA.lng + 0.05, lat: LAMKA.lat });
      expect(fresh).not.toContain(s!.id);
    } finally {
      await q(`update stores set delivery_radius_m = $2 where id = $1`, [
        s!.id,
        s!.delivery_radius_m,
      ]);
    }
  });
});
