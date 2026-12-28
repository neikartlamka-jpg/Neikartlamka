export function distanceText(m: number | null): string | null {
  if (m == null) return null;
  if (m < 1000) return `${Math.max(50, Math.round(m / 50) * 50)} m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`;
}

/** "Arrives in 35-45 min" or "Arrives tomorrow by 1 pm" from a short ETA label. */
/** Same wording as the web (handles "Ready in N days" for made-to-order items). */
export { arrivalText as arrival } from "@toumun/domain";
