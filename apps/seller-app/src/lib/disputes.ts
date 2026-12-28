/** Labels for the disputes list and thread. The rules are shared with the seller website (@toumun/domain). */
import type { SellerCaseMessage, SellerCaseRow, TicketStatus } from "@toumun/contracts";
import { caseDeadline, caseSpan, caseStatusLabel } from "@toumun/domain";
import { ts } from "@toumun/i18n/seller";
import type { BadgeTone } from "@toumun/ui-native";

export function caseStatus(kind: SellerCaseRow["kind"], status: TicketStatus): [string, BadgeTone] {
  const { key, tone } = caseStatusLabel(kind, status);
  return [ts(`seller.disputes.status.${key}`), tone];
}

export const KIND_LABEL: Record<SellerCaseRow["kind"], string> = {
  dispute: ts("seller.disputes.kind.dispute"),
  help: ts("seller.disputes.kind.help"),
  grievance: ts("seller.disputes.kind.grievance"),
};

/** "45 min", "5 hours", "2 days". */
export function span(minutes: number): string {
  const { unit, count } = caseSpan(minutes);
  return ts(`seller.disputes.${unit}`, { count });
}

/** The running deadline in words; `late` shows red, `soon` (under six hours) amber. */
export function deadline(
  row: Pick<SellerCaseRow, "kind" | "clock" | "minutesLeft">,
): { text: string; late: boolean; soon: boolean } | null {
  const d = caseDeadline(row);
  if (!d) return null;
  return { text: ts(`seller.disputes.${d.key}`, { time: span(d.minutes) }), late: d.late, soon: d.soon };
}

/** Who wrote a message, as the shop sees it. */
export function author(m: SellerCaseMessage, isDispute: boolean): string {
  if (m.mine) return ts("seller.disputes.author.you");
  if (m.authorRole === "seller") return m.authorName ?? ts("seller.disputes.author.recorded");
  if (m.authorRole === "customer")
    return isDispute ? ts("seller.disputes.author.customer") : ts("seller.disputes.author.you");
  if (m.authorRole === "system") return ts("seller.disputes.author.system");
  return ts("seller.disputes.author.support");
}
