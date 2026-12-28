import type { PayoutLine } from "@toumun/contracts";

/** Orders that ended without a sale: the shop earns nothing on them. */
export const LOST = new Set(["cancelled", "rejected", "refunded", "rto_delivered"]);

/** What the shop finally keeps from one order, after refunds taken back. */
export const netOf = (l: PayoutLine) =>
  LOST.has(l.status) ? 0 : Math.max(0, l.payablePaise - l.refundAdjustmentPaise);

/** "2026-12" style month from a search param, or null for everything. */
export function monthParam(v: string | string[] | null | undefined): string | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : null;
}

/** Month of an ISO time in India time, as "2026-12". */
const istMonth = (iso: string) =>
  new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 7);

export function linesFor(lines: PayoutLine[], month: string | null) {
  return month ? lines.filter((l) => istMonth(l.date) === month) : lines;
}

export function totalsOf(lines: PayoutLine[]) {
  const sum = (f: (l: PayoutLine) => number) => lines.reduce((n, l) => n + f(l), 0);
  const live = (f: (l: PayoutLine) => number) => (l: PayoutLine) => (LOST.has(l.status) ? 0 : f(l));
  return {
    sale: sum(live((l) => l.grossPaise)),
    discountFunded: sum(live((l) => l.discountFundedPaise)),
    commission: sum(live((l) => l.commissionPaise)),
    taxes: sum(live((l) => l.taxesPaise)),
    paymentFee: sum(live((l) => l.paymentFeePaise)),
    refunds: sum((l) => l.refundAdjustmentPaise),
    net: sum(netOf),
  };
}

export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
