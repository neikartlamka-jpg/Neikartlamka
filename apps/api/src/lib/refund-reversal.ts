import type { JournalLine } from "./journal";

export interface EntryLine {
  code: string;
  seller_id: string | null;
  debit_paise: string | number;
  credit_paise: string | number;
}

/**
 * The reversing lines for a refund of `refundPaise` against a seller order's money entry (capture or COD collection).
 * A full refund flips every line exactly. A partial refund (an amount, or some items — phase2plan.md 4.4) flips each
 * line in proportion, in whole paise, and then evens out the rounding on the largest line so the entry still
 * balances. Summed over several partial refunds that reach the order total, every account returns to where it was
 * (to within the rounding of each step).
 */
export function reversalLines(lines: EntryLine[], refundPaise: number): JournalLine[] {
  const rows = lines.map((l) => ({ account: l.code, sellerId: l.seller_id ?? undefined, debit: Number(l.debit_paise), credit: Number(l.credit_paise) }));
  const total = rows.reduce((n, l) => n + l.debit, 0);
  if (total <= 0) return [];
  if (refundPaise >= total) return rows.map((l) => ({ account: l.account, sellerId: l.sellerId, debit: l.credit, credit: l.debit }));
  const f = refundPaise / total;
  const out = rows.map((l) => ({ account: l.account, sellerId: l.sellerId, debit: Math.round(l.credit * f), credit: Math.round(l.debit * f) }));
  // The line that received the money gives back exactly the refund.
  const source = out.reduce((best, l, i) => (l.credit > (out[best]?.credit ?? -1) ? i : best), 0);
  out[source]!.credit = refundPaise - out.filter((_, i) => i !== source).reduce((n, l) => n + l.credit, 0);
  const diff = out.reduce((n, l) => n + l.debit, 0) - out.reduce((n, l) => n + l.credit, 0);
  if (diff !== 0) {
    const biggest = out.reduce((best, l, i) => (l.debit > (out[best]?.debit ?? -1) ? i : best), 0);
    out[biggest]!.debit -= diff;
  }
  return out.filter((l) => l.debit > 0 || l.credit > 0);
}
