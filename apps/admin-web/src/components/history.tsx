import { auditActionLabel, ta } from "@toumun/i18n/admin";
import type { AdminAuditEntry } from "@toumun/contracts";
import { dateTime, time } from "@/lib/format";
import { groupHistory } from "@/lib/history-groups";
import { DOC_LABEL } from "@/lib/kyc-docs";

/** "Approved the shop" → "approved the shop", so it follows the person's name. */
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

const paperName = (r: string) => DOC_LABEL[r] ?? r.replace(/_/g, " ");

const Dot = () => (
  <span
    aria-hidden="true"
    className="absolute top-1.5 left-0 size-[11px] rounded-full border-2 border-surface bg-control ring-1 ring-line"
  />
);

/**
 * Who did what, newest first. From the append-only audit trail. A run of papers opened by the same person within
 * half an hour shows as one line ("opened papers ×4"); every view is still its own row in the audit log.
 */
export function History({
  items,
  empty = ta("admin.history.empty"),
}: {
  items: AdminAuditEntry[];
  empty?: string;
}) {
  if (!items.length) return <p className="text-body-sm text-ink-3">{empty}</p>;
  return (
    <ol className="relative flex flex-col gap-4 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-line">
      {groupHistory(items).map((line) => {
        if (line.kind === "kycViews") {
          const from = dateTime(line.oldest);
          const sameDay = from.split(", ")[0] === dateTime(line.newest).split(", ")[0];
          return (
            <li key={line.id} className="relative pl-6">
              <Dot />
              <p className="text-body-sm text-ink">
                <span className="font-medium">{line.actorName ?? ta("admin.history.someone")}</span>{" "}
                {ta("admin.sel.history.kycViews", { count: line.count })}
                {line.papers.length ? ` (${line.papers.map(paperName).join(", ")})` : ""}
              </p>
              <p className="mt-0.5 text-caption text-ink-3">
                {from} – {sameDay ? time(line.newest) : dateTime(line.newest)}
              </p>
            </li>
          );
        }
        const h = line.entry;
        return (
          <li key={h.id} className="relative pl-6">
            <Dot />
            <p className="text-body-sm text-ink">
              <span className="font-medium">{h.actorName ?? ta("admin.history.someone")}</span>{" "}
              {lowerFirst(auditActionLabel(h.action))}
              {h.action === "kyc.view" && h.reason ? ` (${paperName(h.reason)})` : ""}
            </p>
            {h.reason && h.action !== "kyc.view" ? (
              <p className="mt-0.5 text-body-sm text-ink-2">“{h.reason}”</p>
            ) : null}
            <p className="mt-0.5 text-caption text-ink-3">{dateTime(h.createdAt)}</p>
          </li>
        );
      })}
    </ol>
  );
}
