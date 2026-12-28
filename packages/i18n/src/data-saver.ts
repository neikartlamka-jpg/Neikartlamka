/** Rendition widths the media service produces (apps/api/src/lib/upload.ts). */
export const MEDIA_SIZES = [200, 400, 800, 1600] as const;
export type MediaSize = (typeof MEDIA_SIZES)[number];

/** Largest rendition we load while data saver is on. */
export const SAVER_MAX: MediaSize = 400;

/**
 * The rendition to fetch for a requested width. With data saver on we take one size smaller and never
 * more than SAVER_MAX: photos stay recognisable, at about a quarter of the bytes.
 */
export function renditionFor(width: number, saver = false): MediaSize {
  const want = saver ? width / 2 : width;
  const size = MEDIA_SIZES.find((s) => s >= want) ?? 1600;
  return saver ? (Math.min(size, SAVER_MAX) as MediaSize) : size;
}

/** Reads a stored data-saver value: "1" on, "0" off, anything else = not chosen (follow the network). */
export function parseDataSaver(v: string | null | undefined): boolean | null {
  return v === "1" ? true : v === "0" ? false : null;
}

/** Network hints that should switch data saver on when the person hasn't chosen (Save-Data, 2G). */
export function slowNetwork(hints: {
  saveData?: boolean | null;
  effectiveType?: string | null;
  cellularGeneration?: string | null;
}): boolean {
  if (hints.saveData) return true;
  if (hints.effectiveType && /^(slow-2g|2g)$/.test(hints.effectiveType)) return true;
  return hints.cellularGeneration === "2g";
}
