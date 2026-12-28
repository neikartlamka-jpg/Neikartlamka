import type { Quote } from "@toumun/contracts";
import { formatINR } from "@toumun/utils/money";
import { useT } from "@toumun/i18n/react";
import { cn } from "@toumun/ui-web";

/**
 * The bill, line by line, exactly as the server priced it. Delivery is shown per shop when there are several.
 * Rendered only inside client components (cart, checkout), so it reads the language with useT.
 */
export function Bill({
  quote,
  paymentMethod,
  stale,
  className,
}: {
  quote: Quote;
  paymentMethod: "online" | "cod";
  stale?: boolean;
  className?: string;
}) {
  const t = useT();
  const offers = quote.offerDiscountPaise;
  const mrpSaving = quote.mrpTotalPaise - quote.subtotalPaise - offers;
  const shops = quote.stores.length;
  const savings = quote.savingsPaise;
  const fee = (p: number) => (p === 0 ? t("cart.free") : formatINR(p));
  return (
    <div
      className={cn("transition-opacity", stale && "opacity-60", className)}
      aria-busy={stale || undefined}
    >
      <dl className="space-y-2.5 text-body-sm">
        <Row
          label={t("web.cart.billPrice", { count: quote.itemCount })}
          value={formatINR(quote.mrpTotalPaise)}
        />
        {mrpSaving > 0 ? (
          <Row label={t("web.cart.billMrpDiscount")} value={`−${formatINR(mrpSaving)}`} good />
        ) : null}
        {offers > 0 ? (
          <Row label={t("web.cart.billShopOffers")} value={`−${formatINR(offers)}`} good />
        ) : null}
        {quote.couponDiscountPaise > 0 ? (
          <Row
            label={t("web.cart.billOfferCode", { code: quote.couponCode ?? "" })}
            value={`−${formatINR(quote.couponDiscountPaise)}`}
            good
          />
        ) : null}
        <Row
          label={shops > 1 ? t("web.cart.billDeliveryShops", { count: shops }) : t("web.cart.billDelivery")}
          value={fee(quote.deliveryFeePaise)}
          good={quote.deliveryFeePaise === 0}
        />
        {shops > 1 ? (
          <div className="-mt-1 space-y-1 border-l-2 border-line pl-3">
            {quote.stores.map((s) => (
              <div key={s.storeId} className="flex justify-between gap-4 text-caption">
                <dt className="truncate text-ink-3">{s.name}</dt>
                <dd className="text-ink-2 tabular-nums">{fee(s.deliveryFeePaise)}</dd>
              </div>
            ))}
          </div>
        ) : null}
        {paymentMethod === "cod" && quote.codFeePaise > 0 ? (
          <Row label={t("web.cart.billCodFee")} value={formatINR(quote.codFeePaise)} />
        ) : null}
        <div className="flex items-baseline justify-between border-t border-dashed border-line pt-3 text-body">
          <dt className="font-semibold text-ink">{t("web.cart.billTotal")}</dt>
          <dd className="text-h3 font-semibold text-ink tabular-nums">
            {formatINR(quote.totalPaise)}
          </dd>
        </div>
      </dl>
      <p className="mt-1 text-caption text-ink-3">{t("web.cart.billGst")}</p>
      {savings > 0 ? (
        <p className="mt-3 rounded-sm bg-success-subtle px-3 py-2 text-body-sm font-medium text-success">
          {t("web.cart.billSavings", { amount: formatINR(savings) })}
        </p>
      ) : null}
    </div>
  );
}

function Row({ label, value, good }: { label: string; value: string; good?: boolean }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-ink-2">{label}</dt>
      <dd className={cn("tabular-nums", good ? "text-success" : "text-ink")}>{value}</dd>
    </div>
  );
}
