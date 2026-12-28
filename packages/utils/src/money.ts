/**
 * Money is always an integer number of paise (1 rupee = 100 paise).
 * Never use floats for money; never send prices from the client.
 */
export type Paise = number;

export function assertPaise(value: number): asserts value is Paise {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Money must be integer paise, got ${value}`);
}

export const rupees = (amount: number): Paise => Math.round(amount * 100);

/** Basis points (1% = 100 bps) applied to paise, rounded half-up to the nearest paisa. */
export function applyBps(amount: Paise, bps: number): Paise {
  assertPaise(amount);
  return Math.round((amount * bps) / 10_000);
}

export function sum(values: readonly Paise[]): Paise {
  return values.reduce((total, v) => total + v, 0);
}

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

const inrExact = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "₹1,24,999" for whole rupees, "₹340.50" when there are paise. Indian digit grouping. */
export function formatINR(amount: Paise, options: { exact?: boolean } = {}): string {
  const value = amount / 100;
  if (options.exact) return inrExact.format(value);
  return Number.isInteger(value) ? inr.format(value) : inrExact.format(value);
}

/** Whole-number discount percentage, floored so we never overstate a saving. */
export function discountPercent(mrp: Paise, price: Paise): number {
  if (mrp <= 0 || price >= mrp) return 0;
  return Math.floor(((mrp - price) / mrp) * 100);
}

/** Screen-reader friendly price text: "₹340, was ₹400". */
export function spokenPrice(price: Paise, mrp?: Paise): string {
  if (mrp && mrp > price) return `${formatINR(price)}, was ${formatINR(mrp)}`;
  return formatINR(price);
}

/**
 * Whole rupees typed by a customer (a price filter: "500", "1,200", "₹ 99") as paise; undefined when the
 * text is empty, not a number or not above zero. The API checks the value again.
 */
export function parseRupees(text: string | null | undefined): Paise | undefined {
  const digits = (text ?? "").replace(/[₹,\s]/g, "");
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(digits)) return undefined;
  const paise = Math.round(Number(digits) * 100);
  return paise > 0 ? paise : undefined;
}

/** A price filter as one chip label: "₹200 – ₹500", "Over ₹200" or "Under ₹500"; null when there is none. */
export function priceRangeLabel(minPaise?: Paise, maxPaise?: Paise): string | null {
  if (minPaise && maxPaise) return `${formatINR(minPaise)} – ${formatINR(maxPaise)}`;
  if (minPaise) return `Over ${formatINR(minPaise)}`;
  if (maxPaise) return `Under ${formatINR(maxPaise)}`;
  return null;
}
