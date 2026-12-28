import Link from "@/components/link";
import { Avatar, Rating, cn } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import type { StoreCard as Store } from "@toumun/contracts";
import { distanceText } from "@/lib/format";
import { mediaSrc } from "@/lib/media";
import { getT } from "@/lib/prefs";

/** A shop is a person: owner initials, where they are, how far, what delivery costs. */
export async function StoreCard({ s, className }: { s: Store; className?: string }) {
  const t = await getT();
  const dist = distanceText(s.distanceM);
  return (
    <article className={cn("relative flex gap-3 rounded-md border border-line bg-surface p-4 transition-shadow duration-200 hover:shadow-e2", className)}>
      <Avatar name={s.ownerName} src={mediaSrc(s.logoImage?.key)} size={48} />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-body font-semibold text-ink">
          <Link href={`/s/${s.slug}`} className="after:absolute after:inset-0 after:rounded-md focus-visible:outline-none">
            {s.name}
          </Link>
        </h3>
        <p className="truncate text-body-sm text-ink-2">
          {s.ownerName}
          {s.sinceYear ? t("web.card.since", { year: s.sinceYear }) : ""}
        </p>
        <p className="mt-1 truncate text-caption text-ink-3">
          {s.locality}
          {dist ? ` · ${dist}` : ""}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-3 text-caption text-ink-2">
          <Rating value={s.ratingAvg} count={s.ratingCount} />
          <span aria-hidden="true" className="text-line">|</span>
          <span>
            {s.deliveryFeePaise === 0
              ? t("web.card.freeDelivery")
              : t("web.card.deliveryFee", { amount: formatINR(s.deliveryFeePaise) })}
          </span>
          {!s.isOpen ? (
            <>
              <span aria-hidden="true" className="text-line">|</span>
              <span>{t("web.card.closedNow")}</span>
            </>
          ) : null}
        </div>
      </div>
    </article>
  );
}
