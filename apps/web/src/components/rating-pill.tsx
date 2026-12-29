import { cn } from "@toumun/ui-web";
import { getT } from "@/lib/prefs";

/**
 * Shop rating: "★ 4.7" in ink with an amber star (no solid chip). With no ratings yet it says so plainly.
 * Server component only (shop cards, shop and product pages): it reads the language from the request.
 */
export async function RatingPill({
  value,
  count,
  className,
}: {
  value: number;
  count?: number;
  className?: string;
}) {
  const t = await getT();
  if (!count)
    return (
      <span
        className={cn(
          "inline-flex h-6 items-center text-caption font-medium whitespace-nowrap text-ink-3",
          className,
        )}
      >
        {t("web.reviews.noReviewsYet")}
      </span>
    );
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 text-body-sm font-semibold whitespace-nowrap text-ink tabular-nums",
        className,
      )}
    >
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 fill-warning">
        <path d="M8 1.2l2.06 4.18 4.6.67-3.33 3.25.79 4.58L8 11.72l-4.12 2.16.79-4.58L1.34 6.05l4.6-.67L8 1.2z" />
      </svg>
      {value.toFixed(1)}
      <span className="sr-only">{` ${t("web.reviews.outOf5", { count })}`}</span>
    </span>
  );
}
