/** Labels shared by the disputes list and thread (plain data, server and client). */
import type { SellerCaseRow, TicketStatus } from "@toumun/contracts";
import { caseDeadline, caseSpan, caseStatusLabel } from "@toumun/domain";
import { ts } from "@toumun/i18n/seller";
import type { ChipTone } from "@/components/hub";

export function caseStatus(kind: SellerCaseRow["kind"], status: TicketStatus): [string, ChipTone] {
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

/** The running deadline in words, and whether it is late (rules shared with the seller app: @toumun/domain). */
export function deadline(
  row: Pick<SellerCaseRow, "kind" | "clock" | "minutesLeft">,
): { text: string; late: boolean; soon: boolean } | null {
  const d = caseDeadline(row);
  if (!d) return null;
  return { text: ts(`seller.disputes.${d.key}`, { time: span(d.minutes) }), late: d.late, soon: d.soon };
}
