import { ta } from "@toumun/i18n/admin";
import type { AdminAuditEntry } from "@toumun/contracts";
import { dateTime } from "@/lib/format";

/** Same shape as MarketingHistoryEntry (contracts/admin-marketing.ts). */
type Entry = AdminAuditEntry;

/** "banner.archive" → "Archived"; unknown actions read as plain words ("homepage.publish" → "Published"). */
const VERB: Record<string, string> = {
  create: ta("admin.website.action.create"),
  created: ta("admin.website.action.create"),
  update: ta("admin.website.action.update"),
  updated: ta("admin.website.action.update"),
  edit: ta("admin.website.action.update"),
  save: ta("admin.website.action.update"),
  archive: ta("admin.website.action.archive"),
  archived: ta("admin.website.action.archive"),
  restore: ta("admin.website.action.restore"),
  unarchive: ta("admin.website.action.restore"),
  reorder: ta("admin.website.action.reorder"),
  publish: ta("admin.website.action.publish"),
  published: ta("admin.website.action.publish"),
  save_draft: ta("admin.website.action.saveDraft"),
  draft: ta("admin.website.action.saveDraft"),
  discard_draft: ta("admin.website.action.discardDraft"),
  reset_draft: ta("admin.website.action.resetDraft"),
  reset: ta("admin.website.action.resetDraft"),
  homepage: ta("admin.website.action.homepage"),
};

export function actionLabel(action: string) {
  const last = action.split(".").pop() ?? action;
  const known = VERB[last] ?? VERB[last.replace(/-/g, "_")];
  if (known) return known;
  const words = last.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Who changed what, newest first (the audit trail for one banner, collection, page or the homepage). */
export function WebsiteHistory({ items, empty }: { items: Entry[]; empty?: string }) {
  if (!items.length)
    return <p className="text-body-sm text-ink-3">{empty ?? ta("admin.website.historyEmpty")}</p>;
  return (
    <ol className="relative flex flex-col gap-4 before:absolute before:top-2 before:bottom-2 before:left-[5px] before:w-px before:bg-line">
      {items.map((h) => (
        <li key={h.id} className="relative min-w-0 pl-6">
          <span
            aria-hidden="true"
            className="absolute top-1.5 left-0 size-[11px] rounded-full border-2 border-surface bg-control ring-1 ring-line"
          />
          <p className="text-body-sm break-words text-ink">
            <span className="font-medium">{h.actorName ?? ta("admin.website.someone")}</span>
            {" · "}
            {actionLabel(h.action)}
          </p>
          {h.reason ? (
            <p className="mt-0.5 text-body-sm break-words text-ink-2">“{h.reason}”</p>
          ) : null}
          <p className="mt-0.5 text-caption text-ink-3">
            <time dateTime={h.createdAt}>{dateTime(h.createdAt)}</time>
          </p>
        </li>
      ))}
    </ol>
  );
}
