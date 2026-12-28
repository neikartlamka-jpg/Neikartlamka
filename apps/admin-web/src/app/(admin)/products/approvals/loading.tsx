import { ta } from "@toumun/i18n/admin";

/** The approval queue's frame (list + review pane), so nothing jumps when it loads. */
const bar = "skeleton rounded-xs";

export default function Loading() {
  return (
    <div role="status" aria-label={ta("admin.prod.common.loading")} className="skeleton-delay">
      <div className={`${bar} mb-2 h-7 w-52`} />
      <div className={`${bar} mb-6 h-4 w-96 max-w-full`} />
      <div className="grid gap-5 xl:grid-cols-[minmax(20rem,25rem)_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-md border border-line bg-surface">
          <div className="flex gap-2 border-b border-line px-4 py-3">
            {[48, 56, 72, 80].map((w) => (
              <div key={w} className={`${bar} h-7`} style={{ width: w }} />
            ))}
          </div>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex gap-3 border-b border-line px-4 py-3 last:border-0">
              <div className={`${bar} size-14 shrink-0`} />
              <div className="flex flex-1 flex-col gap-2">
                <div className={`${bar} h-4 w-4/5`} />
                <div className={`${bar} h-3 w-1/2`} />
                <div className={`${bar} h-5 w-24`} />
              </div>
            </div>
          ))}
        </div>
        <div className="hidden flex-col gap-4 rounded-md border border-line bg-surface p-4 xl:flex">
          <div className={`${bar} h-5 w-32`} />
          <div className={`${bar} h-7 w-3/4`} />
          <div className="grid grid-cols-2 gap-3">
            <div className={`${bar} h-40`} />
            <div className={`${bar} h-40`} />
          </div>
          <div className={`${bar} h-24 w-full`} />
        </div>
      </div>
      <span className="sr-only">{ta("admin.prod.common.loading")}</span>
    </div>
  );
}
