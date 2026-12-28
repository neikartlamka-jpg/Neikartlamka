import { SealPercent } from "@phosphor-icons/react/ssr";
import { CopyCode } from "./copy-code";

/** Coupon "tickets": real offers from the coupons table, no countdowns, no fake scarcity. */
export function Offers({ offers }: { offers: { code: string; title: string; detail: string }[] }) {
  if (offers.length === 0) return null;
  return (
    <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 scrollbar-none md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0">
      {offers.map((o) => (
        <li key={o.code} className="w-[82vw] max-w-sm shrink-0 snap-start md:w-auto md:max-w-none">
          <div className="relative flex h-full overflow-hidden rounded-md border border-line bg-surface">
            <div className="flex w-16 shrink-0 items-center justify-center bg-navy-subtle">
              <SealPercent size={28} weight="duotone" aria-hidden className="text-navy" />
            </div>
            {/* Ticket notches */}
            <span aria-hidden="true" className="absolute top-0 left-16 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-line bg-canvas" />
            <span aria-hidden="true" className="absolute bottom-0 left-16 size-3 -translate-x-1/2 translate-y-1/2 rounded-full border border-line bg-canvas" />
            <div className="flex min-w-0 flex-1 flex-col gap-2 border-l border-dashed border-line p-4">
              <p className="text-body-sm font-semibold text-ink">{o.title}</p>
              <p className="text-caption text-ink-3">{o.detail}</p>
              <div className="mt-auto pt-1">
                <CopyCode code={o.code} />
              </div>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
