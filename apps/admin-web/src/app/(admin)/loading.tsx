import { ta } from "@toumun/i18n/admin";
/**
 * Shown while a page's data loads. Shaped like a list page (title, filter tabs, table) so
 * nothing jumps when it arrives, and held back for 300 ms so quick loads never flash.
 */
const bar = "skeleton rounded-xs";

export default function Loading() {
  return (
    <div role="status" aria-label={ta("admin.common.loading")} className="skeleton-delay">
      <div className={`${bar} mb-2 h-7 w-52`} />
      <div className={`${bar} mb-6 h-4 w-96 max-w-full`} />
      <div className="mb-4 flex gap-2 border-b border-line pb-2">
        {[64, 88, 72, 80].map((w) => (
          <div key={w} className={`${bar} h-7`} style={{ width: w }} />
        ))}
      </div>
      <div className="overflow-hidden rounded-md border border-line bg-surface">
        <div className="bg-head h-10 border-b border-line" />
        {Array.from({ length: 7 }, (_, i) => (
          <div
            key={i}
            className="flex items-center gap-4 border-b border-line px-4 py-3.5 last:border-0"
          >
            <div className={`${bar} h-4 w-28`} />
            <div className={`${bar} h-4 flex-1`} style={{ maxWidth: `${40 + ((i * 13) % 35)}%` }} />
            <div className={`${bar} ml-auto h-4 w-16`} />
          </div>
        ))}
      </div>
      <span className="sr-only">{ta("admin.common.loadingEllipsis")}</span>
    </div>
  );
}
