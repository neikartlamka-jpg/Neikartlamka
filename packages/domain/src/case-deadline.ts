/**
 * Disputes and support tickets as a shop sees them (seller website and seller app): which status label and tone a
 * case gets, and how its running deadline reads. Pure data so the website and the app agree; each turns the keys
 * into words with its own message catalogue (`seller.disputes.*` in packages/i18n).
 */

export type CaseKind = "help" | "grievance" | "dispute";
export type CaseStatus = "open" | "acknowledged" | "resolved" | "closed";
export type CaseClock = "ack" | "resolve";
export type CaseTone = "navy" | "info" | "success" | "neutral";

/** Message key suffixes under `seller.disputes.status.*`. */
export type CaseStatusKey = "open" | "acknowledged" | "resolved" | "resolvedTicket" | "closed";

/** The status chip: a decided dispute says "Decided", an answered question "Answered". */
export function caseStatusLabel(kind: CaseKind, status: CaseStatus): { key: CaseStatusKey; tone: CaseTone } {
  if (status === "open") return { key: "open", tone: "navy" };
  if (status === "acknowledged") return { key: "acknowledged", tone: "info" };
  if (status === "resolved") return { key: kind === "dispute" ? "resolved" : "resolvedTicket", tone: "success" };
  return { key: "closed", tone: "neutral" };
}

/** A length of time rounded the way people say it: minutes under an hour, hours under two days, then days. */
export function caseSpan(minutes: number): { unit: "minutes" | "hours" | "days"; count: number } {
  const m = Math.abs(Math.trunc(minutes));
  if (m < 60) return { unit: "minutes", count: Math.max(1, m) };
  if (m < 48 * 60) return { unit: "hours", count: Math.floor(m / 60) };
  return { unit: "days", count: Math.floor(m / (24 * 60)) };
}

/** Message key suffixes under `seller.disputes.*` for the running deadline. */
export type CaseDeadlineKey =
  | "replyDueIn"
  | "replyOverdue"
  | "decisionDueIn"
  | "decisionOverdue"
  | "answerDueIn"
  | "answerOverdue";

/** Under this many minutes left, a deadline shows as "soon" (amber). */
export const CASE_DEADLINE_SOON_MINUTES = 6 * 60;

/**
 * The running deadline: on a dispute the shop's reply (ack clock) and then NEIKart's decision (resolve clock); on a
 * question, NEIKart's answer. Null when no clock runs (decided or closed).
 */
export function caseDeadline(row: {
  kind: CaseKind;
  clock: CaseClock | null;
  minutesLeft: number | null;
}): { key: CaseDeadlineKey; minutes: number; late: boolean; soon: boolean } | null {
  if (!row.clock || row.minutesLeft === null) return null;
  const late = row.minutesLeft < 0;
  const key: CaseDeadlineKey =
    row.kind === "dispute"
      ? row.clock === "ack"
        ? late
          ? "replyOverdue"
          : "replyDueIn"
        : late
          ? "decisionOverdue"
          : "decisionDueIn"
      : late
        ? "answerOverdue"
        : "answerDueIn";
  return { key, minutes: row.minutesLeft, late, soon: !late && row.minutesLeft < CASE_DEADLINE_SOON_MINUTES };
}
