import { sql, type SQL } from "drizzle-orm";

export interface Point {
  lng: number;
  lat: number;
  /** The customer's pincode and locality, when known (for shops that deliver by pincode or locality). */
  pincode?: string;
  locality?: string;
}

/** A geography point literal, or NULL when the customer has not chosen a location yet. */
export const geoPoint = (p?: Point | null): SQL =>
  p ? sql`ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography` : sql`NULL::geography`;

export const encodeCursor = (offset: number): string =>
  Buffer.from(`o:${offset}`).toString("base64url");

export function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  const raw = Buffer.from(cursor, "base64url").toString();
  const n = Number(raw.startsWith("o:") ? raw.slice(2) : NaN);
  return Number.isInteger(n) && n >= 0 && n < 10_000 ? n : 0;
}

/** ltree path ("local.handloom") from URL slugs (["local", "handloom"]). */
export const pathFromSlugs = (slugs: string[]): string =>
  slugs.map((s) => s.replace(/-/g, "_")).join(".");

/** URL href ("/c/local/handloom") from an ltree path. */
export const hrefFromPath = (path: string): string =>
  `/c/${path
    .split(".")
    .map((s) => s.replace(/_/g, "-"))
    .join("/")}`;
