import { sql } from "drizzle-orm";
import { geohash6 } from "@toumun/db/geo";
import type { Db } from "../db";
import { env } from "../env";
import { deliversTo } from "./delivery-area";
import { geoPoint, type Point } from "./sql";
import { sharedValkey, valkeyShortStore, type ShortStore } from "./valkey";

/**
 * Serviceability cache (phase1plan.md, API table: "stores serving a point … cached per geohash-6 for 5 min").
 * Listings ask "which shops deliver here?" on every page; the answer only changes when a shop edits its
 * delivery area, so it is kept per geohash-6 cell (~1.2 × 0.6 km) plus pincode and locality for 5 minutes.
 *
 * Only the delivery-area part is cached. Whether a shop is active, open or deleted is still read live, and
 * checkout always checks the exact address without the cache, so a stale cell can only show or hide a
 * listing for up to 5 minutes, never take an order the shop can't deliver.
 */
const TTL_MS = 5 * 60_000;

let store: ShortStore = valkeyShortStore(sharedValkey(env.VALKEY_URL), `tb:${env.NODE_ENV}:svc:`);
// Tests change shops' delivery areas and expect listings to follow at once; they switch it on to test it.
let enabled = env.NODE_ENV !== "test";

/** Test helper: switch the cache on or off and start from empty. */
export async function useServiceabilityCache(on: boolean, s?: ShortStore): Promise<void> {
  enabled = on;
  if (s) store = s;
  await store.reset();
}

export function serviceabilityKey(point: Point): string {
  return `${geohash6(point)}:${point.pincode ?? ""}:${(point.locality ?? "").trim().toLowerCase()}`;
}

/** Ids of stores whose delivery area covers the point, or null when no point is known (or the cache is off). */
export async function storesDeliveringTo(db: Db, point?: Point | null): Promise<string[] | null> {
  if (!point || !enabled) return null;
  const key = serviceabilityKey(point);
  const hit = await store.get(key).catch(() => null);
  if (hit) {
    try {
      const ids = JSON.parse(hit) as unknown;
      if (Array.isArray(ids) && ids.every((x) => typeof x === "string")) return ids;
    } catch {
      // Unreadable entry: compute again below.
    }
  }
  const r = await db.execute<{ id: string }>(
    sql`select s.id from stores s where s.deleted_at is null and ${deliversTo(geoPoint(point), point)}`,
  );
  const ids = r.rows.map((x) => x.id);
  await store.set(key, JSON.stringify(ids), TTL_MS).catch(() => undefined);
  return ids;
}
