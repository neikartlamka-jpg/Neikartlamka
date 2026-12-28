/**
 * A rider's jobs in route order (phase1plan.md, rider: "Assigned pickups and drops in route order").
 *
 *  - Every pickup comes before every drop: collect the parcels first, then deliver them.
 *  - Stops at one place (one shop, or one customer address) are grouped, so the rider collects or hands over
 *    everything there in one visit.
 *  - From each stop the nearest remaining place is next (straight-line distance between the stored map points).
 *  - With no point to measure from (the rider's position isn't known), or for a place without a map point,
 *    the earliest promised time comes first (1-hour orders), then the order the jobs were given in.
 */

export interface GeoPoint {
  lng: number;
  lat: number;
}

export interface RouteStop {
  /** Picked up (at a shop, or a customer for a return) or dropped (at a customer, or a shop). */
  phase: "pickup" | "drop";
  /** Stops sharing a key are at the same place and are done in one visit (e.g. "shop:<store id>"). */
  placeKey: string;
  /** Where the stop is; null (or 0,0) when the map point is missing. */
  point: GeoPoint | null;
  /** ISO time the delivery is promised by (1-hour orders); null for ordinary orders. */
  promisedBy: string | null;
}

const EARTH_M = 6_371_008.8;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: GeoPoint, b: GeoPoint): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const usable = (p: GeoPoint | null | undefined): p is GeoPoint =>
  p != null &&
  Number.isFinite(p.lat) &&
  Number.isFinite(p.lng) &&
  Math.abs(p.lat) <= 90 &&
  Math.abs(p.lng) <= 180 &&
  !(p.lat === 0 && p.lng === 0);

const dueOf = (s: RouteStop) => {
  const t = s.promisedBy ? Date.parse(s.promisedBy) : NaN;
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY;
};

interface Place<T> {
  stops: T[];
  point: GeoPoint | null;
  due: number;
  first: number;
}

/** Orders one phase's places nearest-next from `from`; returns the stops and where the rider ends up. */
function orderPhase<T extends RouteStop>(
  stops: { stop: T; index: number }[],
  from: GeoPoint | null,
): { ordered: T[]; end: GeoPoint | null } {
  const places = new Map<string, Place<T>>();
  for (const { stop, index } of stops) {
    const p = places.get(stop.placeKey);
    if (p) {
      p.stops.push(stop);
      p.due = Math.min(p.due, dueOf(stop));
      p.point ??= usable(stop.point) ? stop.point : null;
    } else
      places.set(stop.placeKey, {
        stops: [stop],
        point: usable(stop.point) ? stop.point : null,
        due: dueOf(stop),
        first: index,
      });
  }
  const urgency = (a: Place<T>, b: Place<T>) => a.due - b.due || a.first - b.first;
  const located = [...places.values()].filter((p) => p.point);
  const unlocated = [...places.values()].filter((p) => !p.point).sort(urgency);
  const ordered: T[] = [];
  let at = usable(from) ? from : null;
  while (located.length) {
    let best = 0;
    for (let i = 1; i < located.length; i++) {
      const a = located[i]!;
      const b = located[best]!;
      const closer = at ? distanceM(at, a.point!) - distanceM(at, b.point!) : 0;
      // Within a metre counts as the same distance: the earlier promise goes first.
      if (closer < -1 || (Math.abs(closer) <= 1 && urgency(a, b) < 0)) best = i;
    }
    const next = located.splice(best, 1)[0]!;
    ordered.push(...[...next.stops].sort((a, b) => dueOf(a) - dueOf(b)));
    at = next.point;
  }
  for (const p of unlocated) ordered.push(...[...p.stops].sort((a, b) => dueOf(a) - dueOf(b)));
  return { ordered, end: at };
}

/**
 * The stops in the order to do them. `start` is where the rider is, when known. Stable: equal stops keep
 * the order they were given in.
 */
export function routeOrder<T extends RouteStop>(stops: readonly T[], start?: GeoPoint | null): T[] {
  const indexed = stops.map((stop, index) => ({ stop, index }));
  const pickups = orderPhase(
    indexed.filter((s) => s.stop.phase === "pickup"),
    start ?? null,
  );
  const drops = orderPhase(
    indexed.filter((s) => s.stop.phase === "drop"),
    pickups.end ?? start ?? null,
  );
  return [...pickups.ordered, ...drops.ordered];
}
