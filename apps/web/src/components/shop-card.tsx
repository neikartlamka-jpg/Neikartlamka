import Image from "@/components/img";
import Link from "@/components/link";
import { Clock } from "@phosphor-icons/react/ssr";
import { Avatar, Badge, cn } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import type { StoreCard } from "@toumun/contracts";
import type { Translate } from "@toumun/i18n";
import { distanceText } from "@/lib/format";
import { getT } from "@/lib/prefs";
import { mediaSrc } from "@/lib/media";
import { adHref, adRel } from "@/lib/ads";
import { AdPixel } from "./ad-pixel";
import { LoomTile } from "./loom-tile";
import { RatingPill } from "./rating-pill";

function offerLine(s: StoreCard, t: Translate): string | null {
  if (s.deliveryFeePaise === 0) return t("web.card.freeDelivery");
  if (s.freeDeliveryAbovePaise)
    return t("web.card.freeDeliveryAbove", { amount: formatINR(s.freeDeliveryAbovePaise) });
  return null;
}

/**
 * Photo-led shop card: what the shop sells, how fast, how good — in that order.
 * The whole card is one link.
 */
export async function ShopCard({
  s,
  priority = false,
  className,
}: {
  s: StoreCard;
  priority?: boolean;
  className?: string;
}) {
  const t = await getT();
  const [a, b, c] = s.previews;
  const offer = offerLine(s, t);
  const dist = distanceText(s.distanceM);
  return (
    <article className={cn("card-lift group relative flex flex-col rounded-md", className)}>
      <div className="relative aspect-[16/10] overflow-hidden rounded-sm bg-loom">
        <LoomTile category="shop" shop={s.name} />
        {a && b && c ? (
          <div className="grid size-full grid-cols-[2fr_1fr] grid-rows-2 gap-0.5">
            <div className="relative row-span-2">
              <Image
                src={a.key}
                alt=""
                fill
                priority={priority}
                sizes="(min-width: 80rem) 200px, (min-width: 48rem) 22vw, 60vw"
                className="object-cover"
              />
            </div>
            <div className="relative">
              <Image
                src={b.key}
                alt=""
                fill
                sizes="(min-width: 48rem) 110px, 30vw"
                className="object-cover"
              />
            </div>
            <div className="relative">
              <Image
                src={c.key}
                alt=""
                fill
                sizes="(min-width: 48rem) 110px, 30vw"
                className="object-cover"
              />
            </div>
          </div>
        ) : a ? (
          <Image
            src={a.key}
            alt=""
            fill
            priority={priority}
            sizes="(min-width: 48rem) 320px, 100vw"
            className="object-cover"
          />
        ) : null}
        <div className="pointer-events-none absolute inset-0 bg-linear-to-t from-ink/80 via-ink/10 to-transparent transition-opacity duration-200 group-hover:opacity-90" />
        {offer ? (
          <p className="absolute right-2.5 bottom-2 left-2.5 truncate text-caption font-semibold text-white sm:text-body-sm">
            {offer}
          </p>
        ) : null}
        {s.adId ? (
          <Badge className="absolute top-2 right-2 bg-surface/90">{t("web.card.sponsored")}</Badge>
        ) : null}
        {!s.isOpen ? (
          <span className="absolute top-3 left-3 rounded-xs bg-surface px-2 py-0.5 text-caption font-medium text-ink">
            {t("web.card.closedNow")}
          </span>
        ) : null}
      </div>
      <div className="flex flex-col gap-1 px-0.5 pt-2.5">
        <h3 className="flex min-w-0 items-center gap-2 text-body font-semibold text-ink group-hover:underline">
          {s.logoImage ? (
            <Avatar name={s.name} src={mediaSrc(s.logoImage.key)} size={24} className="border border-line" />
          ) : null}
          <Link
            href={adHref(s.adId, `/s/${s.slug}`)}
            rel={adRel(s.adId)}
            className="truncate after:absolute after:inset-0 after:rounded-sm focus-visible:outline-none"
          >
            {s.name}
          </Link>
        </h3>
        {/* Wraps as two whole pieces on narrow two-up cards, never word by word; the dot only where they share a line. */}
        <div className="flex flex-wrap items-center gap-x-3 text-body-sm sm:gap-x-2 font-medium text-ink">
          <RatingPill value={s.ratingAvg} count={s.ratingCount} />
          <span className="inline-flex h-6 items-center gap-1 whitespace-nowrap tabular-nums">
            <span aria-hidden="true" className="mr-1 hidden text-ink-3 sm:inline">
              ·
            </span>
            <Clock size={15} weight="bold" aria-hidden />
            {s.etaShort}
          </span>
        </div>
        <p className="truncate text-caption text-ink-2 sm:text-body-sm">
          {s.tagline ?? t("web.card.runBy", { name: s.ownerName })}
        </p>
        <p className="truncate text-caption text-ink-3">
          {t("web.card.shopItems", {
            place: dist ? `${s.locality} · ${dist}` : s.locality,
            count: s.productCount,
          })}
        </p>
      </div>
      <AdPixel adId={s.adId} />
    </article>
  );
}
