import Image from "@/components/img";
import Link from "@/components/link";
import { ArrowRight } from "@phosphor-icons/react/ssr";
import { Avatar } from "@toumun/ui-web";
import type { StoreCard } from "@toumun/contracts";
import { distanceText } from "@/lib/format";
import { mediaSrc } from "@/lib/media";
import { getT } from "@/lib/prefs";

/**
 * One maker, in their own words, beside what they make. A photo of their real work (never a stock
 * "team" photo); without one, the caller hides this block. The quote is set in Plex italic.
 */
export async function Spotlight({
  s,
  story,
  avoid = [],
}: {
  s: StoreCard;
  story: string;
  /** Photo keys already on screen nearby; pick a different one of the shop's photos if we can. */
  avoid?: string[];
}) {
  const t = await getT();
  const photo = s.previews.find((x) => !avoid.includes(x.key)) ?? s.previews[0];
  const dist = distanceText(s.distanceM);
  return (
    <figure
      aria-label={t("web.home.makerLabel", { owner: s.ownerName, shop: s.name })}
      className="flex h-full flex-col overflow-hidden rounded-md bg-thread-subtle/60 ring-1 ring-thread/15"
    >
      {photo ? (
        <div className="relative aspect-[16/9] bg-loom xl:aspect-[2/1]">
          <Image
            src={photo.key}
            alt={photo.alt}
            fill
            sizes="(min-width: 80rem) 480px, (min-width: 48rem) 60vw, 100vw"
            className="object-cover"
          />
        </div>
      ) : null}
      <div className="flex flex-1 flex-col p-5">
        <p className="text-caption font-medium tracking-wide text-thread uppercase">
          {t("web.home.maker")}
        </p>
        <blockquote className="mt-2 text-h3 leading-snug font-normal text-pretty text-ink italic">
          <p className="line-clamp-4">“{story}”</p>
        </blockquote>
        <figcaption className="mt-4 flex items-center gap-3">
          <Avatar name={s.ownerName} src={mediaSrc(s.logoImage?.key)} size={40} />
          <span className="min-w-0 text-body-sm">
            <span className="block font-semibold text-ink">
              {s.ownerName},{" "}
              <span className="font-normal">{s.name}</span>
            </span>
            <span className="block text-ink-3">
              {s.sinceYear ? t("web.home.makerSince", { year: s.sinceYear }) : ""}
              {s.locality}
              {dist ? ` · ${dist}` : ""}
            </span>
          </span>
        </figcaption>
        <Link
          href={`/s/${s.slug}`}
          className="group mt-5 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-body-sm font-semibold text-navy hover:underline"
        >
          {t("web.home.visitShop", { shop: s.name })}
          <ArrowRight
            size={16}
            aria-hidden
            className="transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
          />
        </Link>
      </div>
    </figure>
  );
}
