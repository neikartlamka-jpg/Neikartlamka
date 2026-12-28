/**
 * A seller's papers (KYC), read in place. Every paper sits in a MediaFrame (fixed ratio, letterboxed, zoomable),
 * so a huge or oddly shaped photo never overflows; PDFs show as a file tile that opens in a new tab. Files only
 * stream through the /kyc/:id proxy (sellers.review; every view is in the audit log). Server and client safe.
 *
 *   <KycViewer docs={s.documents} />                 // seller page
 *   <KycViewer docs={r.documents} compact />         // approval pane: smaller tiles
 */
import { ta } from "@toumun/i18n/admin";
import { ArrowSquareOut, CaretRight, LockKey, Warning } from "@phosphor-icons/react/ssr";
import { REQUIRED_KYC_DOCS } from "@toumun/contracts/constants";
import type { AdminSellerDetail } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { withBase } from "@/lib/base-path";
import { DOC_LABEL } from "@/lib/kyc-docs";
import { dateShort } from "@/lib/format";
import { MediaFrame } from "./media-frame";
import { Chip } from "./ui";

type Doc = AdminSellerDetail["documents"][number];

/** The order reviewers read papers in; newest first within a type (re-uploads). */
const ORDER = ["pan", "gst_certificate", "shop_photo", "owner_photo", "address_proof", "fssai"];
const sorted = (docs: Doc[]) =>
  [...docs].sort(
    (a, b) =>
      ORDER.indexOf(a.docType) - ORDER.indexOf(b.docType) ||
      b.uploadedAt.localeCompare(a.uploadedAt),
  );

const STATUS: Record<Doc["status"], { label: string; tone: "success" | "danger" | "neutral" }> = {
  approved: { label: ta("admin.kyc.status.checked"), tone: "success" },
  rejected: { label: ta("admin.kyc.status.rejected"), tone: "danger" },
  pending: { label: ta("admin.kyc.status.unchecked"), tone: "neutral" },
};

export function KycViewer({
  docs,
  compact = false,
  showMissing = true,
  collapsed = false,
}: {
  docs: Doc[];
  compact?: boolean;
  /** Warn about required papers that aren't there. */
  showMissing?: boolean;
  /**
   * Behind "Show the papers": nothing loads (and nothing is logged as viewed) until staff open it. For pages
   * where the papers aren't the point, like a live shop's page.
   */
  collapsed?: boolean;
}) {
  const grid = (
    <>
      <ul
        className={cn(
          "grid min-w-0 gap-3",
          compact
            ? "grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4"
            : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4",
        )}
      >
        {sorted(docs).map((d) => {
          const label = DOC_LABEL[d.docType] ?? d.docType;
          const url = withBase(`/kyc/${d.id}`);
          const st = STATUS[d.status];
          return (
            <li key={d.id} className="flex min-w-0 flex-col gap-1.5">
              <MediaFrame
                src={url}
                unoptimized
                alt={label}
                kind={d.kind}
                ratio="4/3"
                fit="contain"
                zoomable={d.kind === "image"}
                sizes="(max-width: 640px) 50vw, 320px"
              />
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <p className="min-w-0 truncate text-body-sm font-medium text-ink">{label}</p>
                <Chip tone={st.tone}>{st.label}</Chip>
              </div>
              <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-caption text-ink-3">
                <span>{ta("admin.sel.papers.uploaded", { date: dateShort(d.uploadedAt) })}</span>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-h-8 items-center gap-1 font-medium text-navy hover:underline"
                >
                  {ta("admin.kyc.openFull")} <ArrowSquareOut size={12} aria-hidden />
                  <span className="sr-only">
                    {" "}
                    {label}, {ta("admin.common.opensInNewTab")}
                  </span>
                </a>
              </p>
              {d.rejectReason ? (
                <p className="text-caption break-words text-danger">{d.rejectReason}</p>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex items-center gap-1.5 text-caption text-ink-3">
        <LockKey size={14} aria-hidden /> {ta("admin.kyc.private")}
      </p>
    </>
  );
  const missing = REQUIRED_KYC_DOCS.filter((r) => !docs.some((d) => d.docType === r));
  return (
    <div className="min-w-0">
      {showMissing && missing.length ? (
        <p className="mb-3 flex items-start gap-2 rounded-sm bg-warning-subtle px-3 py-2 text-body-sm text-warning">
          <Warning size={18} aria-hidden className="mt-px shrink-0" />
          {ta("admin.kyc.missing", { docs: missing.map((m) => DOC_LABEL[m]).join(", ") })}
        </p>
      ) : null}
      {docs.length === 0 ? (
        <p className="text-body-sm text-ink-3">{ta("admin.sel.papers.none")}</p>
      ) : collapsed ? (
        <details className="group min-w-0">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-sm text-body-sm font-medium text-navy hover:underline [&::-webkit-details-marker]:hidden">
            <CaretRight
              size={14}
              aria-hidden
              className="transition-transform group-open:rotate-90"
            />
            {ta("admin.sel.papers.show", { count: docs.length })}
          </summary>
          <div className="mt-3">{grid}</div>
        </details>
      ) : (
        grid
      )}
    </div>
  );
}
