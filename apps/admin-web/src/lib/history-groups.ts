import type { AdminAuditEntry } from "@toumun/contracts";

/** Opening papers again within this time counts as the same look (display only; every audit row stays). */
export const KYC_VIEW_GROUP_MINUTES = 30;

/** One line of History: a single entry, or a run of the same person opening papers. */
export type HistoryLine =
  | { kind: "one"; entry: AdminAuditEntry }
  | {
      kind: "kycViews";
      id: string;
      actorName: string | null;
      count: number;
      /** Paper types opened (audit reason), first seen first, each once. */
      papers: string[];
      newest: string;
      oldest: string;
    };

/**
 * Folds consecutive kyc.view entries (newest first, as History lists them) by the same staff member, all within
 * KYC_VIEW_GROUP_MINUTES of the run's newest one, into one line ("Opened papers ×4"). Other entries pass through.
 */
export function groupHistory(
  items: readonly AdminAuditEntry[],
  minutes = KYC_VIEW_GROUP_MINUTES,
): HistoryLine[] {
  const out: HistoryLine[] = [];
  const windowMs = minutes * 60_000;
  for (const h of items) {
    const last = out.at(-1);
    if (h.action === "kyc.view" && last) {
      const run: Extract<HistoryLine, { kind: "kycViews" }> | null =
        last.kind === "kycViews"
          ? last
          : last.entry.action === "kyc.view"
            ? {
                kind: "kycViews",
                id: last.entry.id,
                actorName: last.entry.actorName,
                count: 1,
                papers: last.entry.reason ? [last.entry.reason] : [],
                newest: last.entry.createdAt,
                oldest: last.entry.createdAt,
              }
            : null;
      const gap = run ? Date.parse(run.newest) - Date.parse(h.createdAt) : Number.NaN;
      if (run && run.actorName === h.actorName && gap >= 0 && gap <= windowMs) {
        run.count += 1;
        run.oldest = h.createdAt;
        if (h.reason && !run.papers.includes(h.reason)) run.papers.push(h.reason);
        out[out.length - 1] = run;
        continue;
      }
    }
    out.push({ kind: "one", entry: h });
  }
  return out;
}
