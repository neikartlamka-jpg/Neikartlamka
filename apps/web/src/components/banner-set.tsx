"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import type { HomeBanner } from "@toumun/contracts";
import { Badge, cn } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import Image from "@/components/img";
import Link from "@/components/link";
import { adHref, adRel } from "@/lib/ads";
import { AdPixel } from "./ad-pixel";

/**
 * The home banner set (phase1plan.md Home). The shopper moves through it by hand: swipe or scroll on
 * touch and trackpads, the previous/next buttons, or the arrow keys. It never moves on a timer.
 *
 * - Each slide has a fixed shape (photo box with an aspect ratio), so nothing shifts while photos load.
 * - Sponsored banners carry a visible "Sponsored" label; others carry none.
 * - Reduced motion: the buttons jump straight to the slide instead of scrolling smoothly.
 */
export function BannerSet({ banners }: { banners: HomeBanner[] }) {
  const t = useT();
  const trackRef = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  const [index, setIndex] = useState(0);
  const count = banners.length;
  const many = count > 1;
  // Text-only sets stay short; once any banner has a photo, every slide takes the photo shape.
  const tall = banners.some((b) => b.image);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const slides = () =>
    Array.from(trackRef.current?.children ?? []).filter(
      (el): el is HTMLElement => el instanceof HTMLElement,
    );

  // Which slide is showing: the one whose left edge is nearest the track's scroll position.
  function onScroll() {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const track = trackRef.current;
      if (!track) return;
      const gaps = slides().map((el) => Math.abs(el.offsetLeft - track.scrollLeft));
      setIndex(gaps.indexOf(Math.min(...gaps)));
    });
  }

  function go(to: number, moveFocus = false) {
    const track = trackRef.current;
    const target = Math.max(0, Math.min(count - 1, to));
    const slide = slides()[target];
    if (!track || !slide) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    track.scrollTo({ left: slide.offsetLeft, behavior: reduce ? "auto" : "smooth" });
    setIndex(target);
    if (moveFocus) slide.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
  }

  // Left and right arrow keys on a banner or a button move through the set. On a banner, focus follows.
  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (!many || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    go(index + step, e.currentTarget instanceof HTMLAnchorElement);
  }

  const current = banners[index];

  return (
    <section
      aria-roledescription={many ? "carousel" : undefined}
      aria-label={t("web.home.banners")}
    >
      <div
        ref={trackRef}
        id="home-banners"
        onScroll={many ? onScroll : undefined}
        className="relative flex snap-x snap-mandatory scrollbar-none gap-3 overflow-x-auto overscroll-x-contain rounded-md"
      >
        {banners.map((b, i) => (
          <div
            key={`${b.href}-${i}`}
            role={many ? "group" : undefined}
            aria-roledescription={many ? "slide" : undefined}
            aria-label={many ? t("web.home.bannerPosition", { index: i + 1, count }) : undefined}
            className="flex w-full shrink-0 snap-start snap-always"
          >
            <Slide
              banner={b}
              first={i === 0}
              tall={tall}
              tabbable={i === index}
              onKeyDown={many ? onKeyDown : undefined}
            />
          </div>
        ))}
      </div>

      {many ? (
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-caption text-ink-3 tabular-nums">
            <span aria-hidden="true" className="flex gap-1">
              {banners.map((b, i) => (
                <span
                  key={`${b.href}-${i}`}
                  className={cn(
                    "h-1.5 rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none",
                    i === index ? "w-4 bg-navy" : "w-1.5 bg-control",
                  )}
                />
              ))}
            </span>
            <span aria-hidden="true">
              {t("web.home.bannerPosition", { index: index + 1, count })}
            </span>
            {/* Screen readers hear which banner is showing after a swipe or button press. */}
            <span className="sr-only" aria-live="polite" aria-atomic="true">
              {current
                ? t("web.home.bannerAnnounce", { index: index + 1, count, title: current.title })
                : ""}
            </span>
          </p>
          <div className="flex gap-1.5">
            <NavButton
              label={t("web.home.prevBanner")}
              disabled={index === 0}
              onClick={() => go(index - 1)}
              onKeyDown={onKeyDown}
            >
              <CaretLeft size={16} weight="bold" aria-hidden />
            </NavButton>
            <NavButton
              label={t("web.home.nextBanner")}
              disabled={index === count - 1}
              onClick={() => go(index + 1)}
              onKeyDown={onKeyDown}
            >
              <CaretRight size={16} weight="bold" aria-hidden />
            </NavButton>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** aria-disabled (not disabled) so focus stays on the button at either end of the set. */
function NavButton({
  label,
  disabled,
  onClick,
  onKeyDown,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-controls="home-banners"
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex size-10 items-center justify-center rounded-full bg-surface text-ink shadow-e1 ring-1 ring-line transition-[background-color,transform] duration-150 motion-reduce:transition-none",
        disabled
          ? "cursor-default text-ink-3 opacity-50"
          : "hover:bg-navy-subtle hover:text-navy active:scale-[0.96] motion-reduce:active:scale-100",
      )}
    >
      {children}
    </button>
  );
}

function Slide({
  banner: b,
  first,
  tall,
  tabbable,
  onKeyDown,
}: {
  banner: HomeBanner;
  first: boolean;
  tall: boolean;
  tabbable: boolean;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const t = useT();
  const text = (
    <span className="flex min-w-0 flex-col justify-center gap-1.5 p-4 sm:p-6 lg:p-8">
      {b.isSponsored ? (
        <Badge className="w-fit bg-surface ring-1 ring-line">{t("web.card.sponsored")}</Badge>
      ) : null}
      <span className="line-clamp-2 text-h3 font-semibold text-balance text-ink sm:text-h2">
        {b.title}
      </span>
      {b.subtitle ? (
        <span className="line-clamp-2 max-w-[48ch] text-body-sm text-ink-2 sm:text-body">
          {b.subtitle}
        </span>
      ) : null}
      <span className="mt-1 inline-flex items-center gap-1 text-body-sm font-semibold text-navy">
        {t("web.home.seeMore")}
        <CaretRight
          size={14}
          weight="bold"
          aria-hidden
          className="transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
        />
      </span>
    </span>
  );

  return (
    <Link
      href={adHref(b.adId, b.href)}
      rel={adRel(b.adId)}
      tabIndex={tabbable ? undefined : -1}
      onKeyDown={onKeyDown}
      className={cn(
        // The hairline border is drawn on top (after:) so the photo can't cover it and the track can't clip it.
        "group relative grid w-full overflow-hidden rounded-md after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:ring-1 after:ring-line/70 after:ring-inset focus-visible:outline-offset-[-3px]",
        b.image
          ? "grid-rows-[auto_1fr] bg-surface sm:aspect-[16/5] sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:grid-rows-1 lg:aspect-[4/1]"
          : tall
            ? "min-h-40 bg-navy-subtle sm:aspect-[16/5] sm:min-h-0 lg:aspect-[4/1]"
            : "min-h-36 bg-navy-subtle",
      )}
    >
      {b.image ? (
        <>
          <span className="relative block aspect-[2/1] w-full bg-sunken sm:order-2 sm:aspect-auto sm:h-full">
            <Image
              src={b.image.key}
              alt={b.image.alt}
              fill
              loading={first ? "eager" : undefined}
              sizes="(min-width: 80rem) 740px, (min-width: 40rem) 60vw, 100vw"
              className="object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
            />
          </span>
          {text}
        </>
      ) : (
        text
      )}
      <AdPixel adId={b.adId} />
    </Link>
  );
}
