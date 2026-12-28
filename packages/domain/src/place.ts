/**
 * The delivery locality a customer browses for (phase1plan.md Header: "Delivering to New Lamka, 795006";
 * Home: locality picker on first visit). The website keeps it in a cookie, the apps on the phone; both
 * read and write it with these helpers so they judge "Shops near you", card ETAs, "Delivery today" and
 * serviceability for the same point.
 */
export interface Place {
  /** Locality name, e.g. "New Lamka". */
  label: string;
  pincode: string;
  lng: number;
  lat: number;
}

/** New Lamka is the default until the customer picks a locality (or, signed in, has a default address). */
export const DEFAULT_PLACE: Place = {
  label: "New Lamka",
  pincode: "795006",
  lng: 93.6911,
  lat: 24.3378,
};

const LABEL_MAX = 60;
const PINCODE = /^[1-9]\d{5}$/;

const finiteIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** A stored place (cookie or phone storage) back as a Place; null when missing or not a valid place. */
export function parsePlace(raw: string | null | undefined): Place | null {
  if (!raw) return null;
  let p: unknown;
  try {
    p = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!p || typeof p !== "object") return null;
  const { label, pincode, lng, lat } = p as Record<string, unknown>;
  if (typeof label !== "string" || typeof pincode !== "string") return null;
  if (!finiteIn(lng, -180, 180) || !finiteIn(lat, -90, 90)) return null;
  return { label: label.trim().slice(0, LABEL_MAX), pincode: pincode.trim().slice(0, 6), lng, lat };
}

/** The text form `parsePlace` reads. */
export const serializePlace = (p: Place): string =>
  JSON.stringify({ label: p.label, pincode: p.pincode, lng: p.lng, lat: p.lat });

/**
 * The catalogue `point` for a place: the map point, plus the pincode and locality when they are usable,
 * so shops that deliver to chosen pincodes or localities (not a radius) are judged correctly.
 */
export function placePoint(p: Place): {
  lng: number;
  lat: number;
  pincode?: string;
  locality?: string;
} {
  const locality = p.label.trim();
  return {
    lng: p.lng,
    lat: p.lat,
    ...(PINCODE.test(p.pincode) ? { pincode: p.pincode } : {}),
    ...(locality ? { locality } : {}),
  };
}

/** A locality from the location list (location.localities) as a place. */
export const placeFromLocality = (l: {
  name: string;
  pincode: string;
  point: { lng: number; lat: number };
}): Place => ({
  label: l.name.trim().slice(0, LABEL_MAX),
  pincode: l.pincode,
  lng: l.point.lng,
  lat: l.point.lat,
});

/** A saved address as a place (its locality, pincode and point). */
export const placeFromAddress = (a: {
  locality: string;
  pincode: string;
  point: { lng: number; lat: number };
}): Place => placeFromLocality({ name: a.locality, pincode: a.pincode, point: a.point });

/** Same locality: the name (any case) and pincode match. Used to mark the current choice in a list. */
export const sameLocality = (p: Place, l: { name: string; pincode: string }): boolean =>
  p.pincode === l.pincode && p.label.trim().toLowerCase() === l.name.trim().toLowerCase();

/** People often type the landmark as "Near the church"; screens add "near" themselves, so drop theirs. */
export function bareLandmark(landmark: string): string {
  return landmark.replace(/^\s*(near|nr\.?)\s+/i, "").trim() || landmark;
}
