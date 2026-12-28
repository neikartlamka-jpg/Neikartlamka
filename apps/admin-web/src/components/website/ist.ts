/**
 * Date and time fields are in India time (IST, UTC+5:30, no daylight saving) whatever the staff member's
 * computer is set to. `<input type="datetime-local">` values ↔ ISO strings with the +05:30 offset.
 */
const IST_MS = 330 * 60_000;

/** ISO → "2026-12-25T10:00" in IST, for a datetime-local input. */
export function toIstInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  return new Date(t + IST_MS).toISOString().slice(0, 16);
}

/** "2026-12-25T10:00" (IST) → "2026-12-25T10:00:00+05:30"; "" → null. */
export function fromIstInput(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  return `${v}:00+05:30`;
}

/** Now, as a datetime-local value in IST (rounded down to the minute). */
export const istNowInput = () => toIstInput(new Date().toISOString());
