"use client";

import Link from "@/components/link";
import {
  ArrowRight,
  CaretLeft,
  Handbag,
  Lightning,
  Storefront,
  Tag,
  Truck,
  Warning,
} from "@/components/icons";
import type { Quote } from "@toumun/contracts";
import { Button, EmptyState, Price, Skeleton, buttonClass, cn } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { useCart, type CartLine } from "./cart";
import { useLocale, useT } from "@toumun/i18n/react";
import { Bill } from "./checkout/bill";
import { PANEL, SummaryTrust } from "./checkout/trust";
import { useQuote } from "./checkout/use-quote";
import { FadeImage } from "./fade-image";
import { LoomTile } from "./loom-tile";
import { OfferNote } from "./offer-note";
import { Stepper } from "./stepper";
import { richMessage } from "@/lib/rich-text";
import { arrivalIn } from "@/lib/format";

type QuoteStore = Quote["stores"][number];

/** Applies what the server found: drops lines that can't be sold, lowers quantities to what's in stock. */
export function fixCart(cart: ReturnType<typeof useCart>, quote: Quote) {
  for (const s of quote.stores) {
    for (const l of s.lines) {
      if (!l.problem) continue;
      if (l.available <= 0 || l.problem === "No longer sold") cart.remove(l.variantId);
      else cart.setQty(l.variantId, Math.min(l.available, l.qty));
    }
  }
}

export function CartView({
  point,
  signedIn,
}: {
  point: { lng: number; lat: number };
  signedIn: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const cart = useCart();
  const { quote, loading, error } = useQuote(
    cart.ready
      ? {
          lines: cart.lines.map((l) => ({ variantId: l.variantId, qty: l.qty })),
          paymentMethod: "online",
          point,
        }
      : null,
  );

  if (!cart.ready) {
    return (
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]" aria-busy="true">
        <Skeleton className="h-72 rounded-md" />
        <Skeleton className="h-80 rounded-md" />
      </div>
    );
  }

  if (cart.lines.length === 0) {
    return (
      <div className={PANEL}>
        <EmptyState
          title={t("cart.empty")}
          body={t("cart.emptyBody")}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/" className={buttonClass()}>
                <Handbag size={18} aria-hidden /> {t("cart.startShopping")}
              </Link>
              <Link href="/orders" className={buttonClass({ variant: "secondary" })}>
                {t("account.orders")}
              </Link>
            </div>
          }
        />
      </div>
    );
  }

  const byStore = new Map<string, CartLine[]>();
  for (const l of cart.lines) byStore.set(l.storeSlug, [...(byStore.get(l.storeSlug) ?? []), l]);
  const lineProblem = new Map(
    quote?.stores.flatMap((s) => s.lines.map((l) => [l.variantId, l] as const)) ?? [],
  );
  const storeQuote = new Map(quote?.stores.map((s) => [s.slug, s] as const) ?? []);
  const hasLineProblems = [...lineProblem.values()].some((l) => l.problem);
  const blocking = quote?.problems ?? [];
  const canProceed = !(blocking.length || hasLineProblems);
  const next = signedIn ? "/checkout" : "/account?next=/checkout";
  const cta = signedIn ? t("cart.checkout") : t("cart.signInToCheckout");

  return (
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-4">
      <div className="flex min-w-0 flex-col gap-3">
        {hasLineProblems && quote ? (
          <div
            role="status"
            className="flex flex-col gap-3 rounded-md bg-warning-subtle p-4 ring-1 ring-warning/30 sm:flex-row sm:items-center"
          >
            <Warning size={22} aria-hidden className="shrink-0 text-warning" />
            <p className="flex-1 text-body-sm text-ink">
              {t("cart.changed")}
            </p>
            <Button size="sm" variant="secondary" onClick={() => fixCart(cart, quote)}>
              {t("cart.update")}
            </Button>
          </div>
        ) : null}

        {[...byStore.entries()].map(([slug, lines]) => {
          const sq = storeQuote.get(slug);
          return (
            <section
              key={slug}
              aria-labelledby={`cart-${slug}`}
              className={cn(PANEL, "overflow-hidden")}
            >
              <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b border-line px-3 py-3 sm:px-5">
                <span className="inline-flex size-8 items-center justify-center rounded-full bg-navy-subtle text-navy">
                  <Storefront size={16} aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-caption text-ink-3">{t("cart.soldBy")}</p>
                  <h2 id={`cart-${slug}`} className="line-clamp-2 text-body-sm font-semibold text-ink">
                    <Link href={`/s/${slug}`} className="hover:underline">
                      {lines[0]!.storeName}
                    </Link>
                  </h2>
                </div>
                {sq ? (
                  <span className="inline-flex items-center gap-1.5 text-caption font-medium text-ink-2">
                    {sq.express ? (
                      <Lightning size={16} weight="fill" aria-hidden className="text-navy" />
                    ) : (
                      <Truck size={16} aria-hidden className="text-navy" />
                    )}
                    {!sq.deliverable ? t("cart.notDeliverable") : sq.express ? t("cart.express") : arrivalIn(locale, sq.etaShort, t)}
                  </span>
                ) : null}
              </header>
              <ul className="divide-y divide-line">
                {lines.map((l) => {
                  const q = lineProblem.get(l.variantId);
                  const unit = q?.unitPricePaise ?? l.pricePaise;
                  const mrp = q?.unitMrpPaise ?? l.mrpPaise;
                  return (
                    <li
                      key={l.variantId}
                      className="grid grid-cols-[5.5rem_1fr] gap-3 px-3 py-4 sm:grid-cols-[7rem_1fr_auto] sm:gap-4 sm:px-5"
                    >
                      <Link
                        href={`/p/${l.productSlug}`}
                        className="relative aspect-square overflow-hidden rounded-sm bg-loom"
                        tabIndex={-1}
                        aria-hidden="true"
                      >
                        <LoomTile shop={l.storeName} size="sm" />
                        {l.imageKey ? (
                          <FadeImage
                            src={l.imageKey}
                            alt=""
                            fill
                            sizes="112px"
                            className="object-cover"
                          />
                        ) : null}
                      </Link>
                      <div className="min-w-0">
                        <Link
                          href={`/p/${l.productSlug}`}
                          className="line-clamp-2 text-body-sm font-medium text-ink hover:underline sm:text-body"
                        >
                          {l.title}
                        </Link>
                        {l.variantLabel ? (
                          <p className="mt-0.5 text-caption text-ink-3">{l.variantLabel}</p>
                        ) : null}
                        {q?.condition ? (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-xs bg-sunken px-1.5 py-0.5 text-caption font-medium text-ink-2">
                            <Tag size={12} aria-hidden />{" "}
                            {t("web.cart.secondHandCondition", { condition: t(`condition.${q.condition}`) })}
                          </span>
                        ) : null}
                        {/* A used item's price is never shown against a struck-through MRP (phase1plan.md 9.11). */}
                        <Price
                          price={unit}
                          mrp={q?.condition ? unit : mrp}
                          size="md"
                          className="mt-1.5"
                          offText={(pct) => t("web.card.percentOff", { pct })}
                        />
                        <OfferNote offer={q?.offer} className="mt-0.5" />
                        {l.qty > 1 ? (
                          <p className="mt-0.5 text-caption text-ink-3 tabular-nums">
                            {t("web.cart.priceForQty", { amount: formatINR(unit * l.qty), qty: l.qty })}
                          </p>
                        ) : null}
                        {q?.problem ? (
                          <p className="mt-1.5 text-caption font-medium text-danger">{q.problem}</p>
                        ) : null}
                      </div>
                      <div className="col-span-2 flex items-center justify-between gap-3 sm:col-span-1 sm:flex-col sm:items-end sm:justify-start">
                        <Stepper
                          size="sm"
                          qty={l.qty}
                          max={Math.max(1, Math.min(l.maxQty, q?.available ?? l.maxQty))}
                          label={l.title}
                          onChange={(n) => cart.setQty(l.variantId, n)}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
              {sq ? <StoreFooter s={sq} /> : null}
            </section>
          );
        })}

        <Link
          href="/"
          className="inline-flex h-11 items-center gap-1.5 self-start rounded-sm px-2 text-body-sm font-medium text-navy hover:bg-navy-subtle"
        >
          <CaretLeft size={14} weight="bold" aria-hidden /> {t("web.cart.continueShopping")}
        </Link>
      </div>

      <aside aria-labelledby="summary" className="flex flex-col gap-3 lg:sticky lg:top-32">
        <div className={PANEL}>
          <h2
            id="summary"
            className="border-b border-line px-5 py-3.5 text-body-sm font-semibold text-ink-2"
          >
            {t("web.cart.priceDetails")}
          </h2>
          <div className="p-5">
            {quote ? (
              <Bill quote={quote} paymentMethod="online" stale={loading} />
            ) : (
              <Skeleton className="h-40" />
            )}
            {quote && quote.codFeePaise > 0 ? (
              <p className="mt-2 text-caption text-ink-3">
                {t("web.cart.codFeeNote", { fee: formatINR(quote.codFeePaise) })}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="mt-3 text-body-sm text-danger">
                {error}
              </p>
            ) : null}
            {blocking.length ? (
              <ul className="mt-4 space-y-1.5 text-body-sm text-danger">
                {blocking.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            ) : null}
            <div className="mt-5 hidden lg:block">
              {canProceed ? (
                <Link href={next} className={buttonClass({ size: "lg", full: true })}>
                  {cta} <ArrowRight size={18} aria-hidden />
                </Link>
              ) : (
                <span aria-disabled="true" className={buttonClass({ size: "lg", full: true })}>
                  {cta}
                </span>
              )}
            </div>
            <p className="mt-3 text-caption text-ink-3">
              {t("web.cart.offerCodeHint")}
            </p>
          </div>
        </div>
        <div className={cn(PANEL, "p-5")}>
          <SummaryTrust />
        </div>
      </aside>

      {/* Phones: total and the action stay in reach above the tab bar. */}
      <div aria-hidden="true" className="h-20 lg:hidden" />
      <div
        className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t border-line bg-surface px-4 py-2.5 shadow-e3 lg:hidden"
        style={{ viewTransitionName: "site-cartbar" }}
      >
        <div className="max-w-xl mx-auto flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-h3 font-semibold text-ink tabular-nums">
              {quote ? formatINR(quote.totalPaise) : "…"}
            </p>
            <a
              href="#summary"
              className="text-caption font-medium text-navy underline underline-offset-2"
            >
              {t("web.cart.viewPriceDetails")}
            </a>
          </div>
          {canProceed ? (
            <Link href={next} className={buttonClass({ size: "lg" })}>
              {cta}
            </Link>
          ) : (
            <span aria-disabled="true" className={buttonClass({ size: "lg" })}>
              {cta}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function StoreFooter({ s }: { s: QuoteStore }) {
  const t = useT();
  const gap = s.freeDeliveryAbovePaise != null ? s.freeDeliveryAbovePaise - s.subtotalPaise : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-3 py-2.5 text-caption sm:px-5">
      <span className="text-ink-2">
        {s.belowMinOrder ? (
          <span className="font-medium text-danger">
            {t("web.cart.belowMinimum", {
              amount: formatINR(s.minOrderPaise - s.subtotalPaise),
              minimum: formatINR(s.minOrderPaise),
            })}
          </span>
        ) : gap != null && gap > 0 ? (
          richMessage(t, "web.cart.addForFreeDelivery", {
            amount: <span className="font-semibold text-ink tabular-nums">{formatINR(gap)}</span>,
          })
        ) : s.deliveryFeePaise === 0 ? (
          <span className="font-medium text-success">{t("cart.freeDelivery")}</span>
        ) : (
          t("cart.delivery")
        )}
      </span>
      <span className="font-medium text-ink tabular-nums">
        {s.deliveryFeePaise === 0 ? t("cart.free") : formatINR(s.deliveryFeePaise)}
      </span>
    </div>
  );
}
