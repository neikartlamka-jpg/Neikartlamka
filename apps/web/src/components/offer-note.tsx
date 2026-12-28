"use client";

import type { OfferInfo } from "@toumun/contracts";
import { useT } from "@toumun/i18n/react";
import { richText } from "@/lib/rich-text";
import { formatDay } from "@toumun/utils/date";
import { formatINR } from "@toumun/utils/money";
import { cn } from "@toumun/ui-web";

/**
 * A live shop offer under a price: the shop's normal price and the offer's real end date.
 * No countdowns or invented deadlines (no fake urgency).
 */
export function OfferNote({ offer, compact, className }: { offer: OfferInfo | null | undefined; compact?: boolean; className?: string }) {
  const t = useT();
  if (!offer) return null;
  const price = <span className="tabular-nums">{formatINR(offer.unitPriceBeforePaise)}</span>;
  return (
    <p className={cn("text-caption text-success", compact && "truncate", className)}>
      <span className="font-medium">{offer.title}</span>
      {" · "}
      <span className="text-ink-3">
        {compact
          ? richText(t("web.card.offerUsually"), { price })
          : richText(t("web.card.offerEnds"), { price, date: formatDay(offer.endsAt) })}
      </span>
    </p>
  );
}
