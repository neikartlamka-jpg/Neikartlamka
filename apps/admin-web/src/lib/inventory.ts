import { ta, type AdminKey } from "@toumun/i18n/admin";
import type { StockVariantOption } from "@toumun/contracts";
import type { Tone } from "@toumun/ui-web";

/**
 * Small shared helpers for the Inventory & warehouse pages (phase2plan.md 4.19). Server and client safe.
 */

/** Plain-English name for a stock movement reason ("transfer_out" → "Transfer out"). */
export function reasonLabel(reason: string): string {
  const key = `admin.inventory.reason.${reason}` as AdminKey;
  const out = ta(key);
  return out === key ? reason.replaceAll("_", " ") : out;
}

export const MOVEMENT_REASON_OPTIONS = [
  "receive",
  "sale",
  "return",
  "transfer_out",
  "transfer_in",
  "damaged",
  "expired",
  "lost",
  "found",
  "count",
  "restock",
] as const;

export const RECEIPT_TONE: Record<string, Tone> = {
  draft: "warning",
  posted: "success",
  cancelled: "neutral",
};
export const TRANSFER_TONE: Record<string, Tone> = {
  draft: "warning",
  sent: "info",
  received: "success",
  cancelled: "neutral",
};
export const COUNT_TONE: Record<string, Tone> = {
  open: "info",
  review: "warning",
  posted: "success",
  cancelled: "neutral",
};

/** "12.50" / "12" → 1250 paise. NaN when not a number. */
export function paiseFromRupees(v: string): number {
  const s = v.replace(/[,₹\s]/g, "");
  if (!s) return Number.NaN;
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return Number.NaN;
  return Math.round(Number(s) * 100);
}

/** 1250 → "12.5"; null → "". For input values. */
export const rupeesFromPaise = (p: number | null | undefined) =>
  p === null || p === undefined ? "" : String(p / 100);

/** Today's date in India as YYYY-MM-DD (for date inputs). */
export function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** Signed change for tables: "+12" / "−3" (a real minus sign). */
export const signed = (n: number) =>
  n > 0 ? `+${n.toLocaleString("en-IN")}` : n < 0 ? `−${Math.abs(n).toLocaleString("en-IN")}` : "0";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A URL id is passed to the API only when it looks like one (otherwise the API refuses the whole request). */
export const uuidOr = (v: string | undefined) => (v && UUID.test(v) ? v : undefined);
/** A YYYY-MM-DD from the URL, or nothing. */
export const isoDateOr = (v: string | undefined) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
/** A page number from the URL, 1–1000. */
export const pageOf = (v: string | undefined) =>
  Math.min(1000, Math.max(1, Math.floor(Number(v)) || 1));

/** A line on the "Receive stock" form (server pages build the first ones from ?variant / a draft). */
export type ReceiptLine = {
  variantId: string;
  title: string;
  variantLabel: string;
  sku: string;
  imageKey: string | null;
  /** The item's cost before this delivery, to compare with the bill. */
  currentCostPaise: number | null;
  qty: string;
  cost: string;
};

export const lineFromOption = (v: StockVariantOption, qty = ""): ReceiptLine => ({
  variantId: v.variantId,
  title: v.title,
  variantLabel: v.variantLabel,
  sku: v.sku,
  imageKey: v.imageKey,
  currentCostPaise: v.costPaise,
  qty,
  cost: rupeesFromPaise(v.costPaise),
});
