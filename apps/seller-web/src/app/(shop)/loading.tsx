import { ts } from "@toumun/i18n/seller";
/**
 * Shown while a hub page's data loads. Shaped like the page header, tabs and a list so nothing
 * jumps when it arrives, and held back for 300 ms so quick loads never flash.
 */
const bar = "skeleton rounded-xs";

export default function Loading() {
  return (
    <div role="status" aria-label={ts("seller.common.loading")} className="skeleton-delay">
      <div className={`${bar} mb-2 h-7 w-44`} />
      <div className={`${bar} mb-6 h-4 w-[28rem] max-w-full`} />
      <div className="mb-4 flex gap-2 border-b border-line pb-2">
        {[72, 64, 84, 80].map((w) => (
          <div key={w} className={`${bar} h-7`} style={{ width: w }} />
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="rounded-sm border border-line bg-surface p-4">
            <div className="flex items-center gap-3">
              <div className={`${bar} h-4 w-36`} />
              <div className={`${bar} h-5 w-16 rounded-full`} />
            </div>
            <div className="mt-4 flex items-center gap-3">
              <div className={`${bar} size-11 rounded-xs`} />
              <div className="flex-1">
                <div className={`${bar} h-4 w-1/2`} />
                <div className={`${bar} mt-2 h-3 w-1/3`} />
              </div>
              <div className={`${bar} hidden h-11 w-36 rounded-sm sm:block`} />
            </div>
          </div>
        ))}
      </div>
      <span className="sr-only">{ts("seller.common.loadingEllipsis")}</span>
    </div>
  );
}
