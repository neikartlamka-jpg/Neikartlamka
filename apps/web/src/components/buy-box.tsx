"use client";

import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check, Truck } from "@/components/icons";
import { Button, Price, cn } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { useT } from "@toumun/i18n/react";
import type { MessageKey } from "@toumun/i18n";
import { useCart } from "./cart";
import { StockAlertButtons } from "./discovery/stock-alerts";
import { OfferNote } from "./offer-note";
import { Stepper } from "./stepper";

const AXIS_LABEL: Record<string, MessageKey> = {
  size: "web.buyBox.axis.size",
  colour: "web.buyBox.axis.colour",
  color: "web.buyBox.axis.colour",
  weight: "web.buyBox.axis.weight",
  pack: "web.buyBox.axis.pack",
  length: "web.buyBox.axis.length",
};

/** Seller-typed axis names ("length", "fit") read as a label: first letter up. */
const axisLabel = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export interface DeliveryPromise {
  lead: string;
  fee: string | null;
  to: string;
}

/**
 * Price, the delivery promise right under it, variant chips, stock and the two actions.
 * On phones a slim buy bar takes over once the main buttons scroll away.
 * Prices are re-checked by the server at checkout.
 */
import type { BuyBoxProduct } from "@/lib/buy-box-product";

export function BuyBox({ p, promise }: { p: BuyBoxProduct; promise: DeliveryPromise }) {
  const t = useT();
  const cart = useCart();
  const router = useRouter();
  const firstAvailable = p.variants.find((v) => v.available > 0) ?? p.variants[0]!;
  const [picked, setPicked] = useState<Record<string, string>>(firstAvailable.options);
  const variant = p.variants.find((v) => Object.entries(picked).every(([k, val]) => v.options[k] === val)) ?? firstAvailable;
  const inCart = cart.qtyOf(variant.id);
  const out = variant.available <= 0;
  // Second-hand items never show a struck-through MRP or discount badge (phase1plan.md 9.11).
  const dropped = !p.secondHand && variant.mrpPaise > variant.pricePaise;
  const label = Object.values(variant.options).join(" · ") || null;

  // Show the phone buy bar only while the real buttons are off screen (never two "Add" in view).
  const actions = useRef<HTMLDivElement>(null);
  const [barVisible, setBarVisible] = useState(false);
  useEffect(() => {
    const el = actions.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setBarVisible(!e!.isIntersecting && e!.boundingClientRect.top < 0));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const add = () =>
    cart.add({
      variantId: variant.id,
      productSlug: p.slug,
      title: p.title,
      variantLabel: label,
      imageKey: p.images[0]?.key ?? null,
      pricePaise: variant.pricePaise,
      mrpPaise: variant.mrpPaise,
      storeName: p.store.name,
      storeSlug: p.store.slug,
      maxQty: Math.min(variant.available, 10),
    });

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Price
          price={variant.pricePaise}
          mrp={p.secondHand ? variant.pricePaise : variant.mrpPaise}
          size="lg"
          offText={(pct) => t("web.card.percentOff", { pct })}
        />
        <OfferNote offer={variant.offer} className="mt-1" />
        <p className="mt-1 text-caption text-ink-3">
          {t("web.buyBox.inclusiveTaxes")}
          {dropped ? ` · ${t("web.buyBox.lowest30d", { price: formatINR(variant.lowest30dPaise) })}` : ""}
        </p>
        <p className="mt-3 flex items-start gap-2.5 rounded-sm bg-canvas px-3 py-2.5 text-body-sm">
          <Truck size={20} aria-hidden className="mt-px shrink-0 text-navy" />
          <span>
            <span className="font-semibold text-ink">{promise.lead}</span>
            {promise.fee ? <span className="text-ink-2"> · {promise.fee}</span> : null}
            <span className="block text-caption text-ink-3">{t("web.buyBox.to", { place: promise.to })}</span>
          </span>
        </p>
      </div>

      {p.optionAxes.map((axis) => (
        <fieldset key={axis.name}>
          <legend className="text-body-sm font-medium text-ink">
            {AXIS_LABEL[axis.name.toLowerCase()] ? t(AXIS_LABEL[axis.name.toLowerCase()]!) : axisLabel(axis.name)}: <span className="font-normal text-ink-2">{picked[axis.name]}</span>
          </legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {axis.values.map((val) => {
              const match = p.variants.find((v) => v.options[axis.name] === val && Object.entries(picked).every(([k, pv]) => k === axis.name || v.options[k] === pv));
              const unavailable = !match || match.available <= 0;
              const selected = picked[axis.name] === val;
              return (
                <label
                  key={val}
                  className={cn(
                    "relative inline-flex h-11 min-w-12 cursor-pointer items-center justify-center rounded-sm border px-4 text-body-sm font-medium transition-colors duration-100",
                    "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-info",
                    selected ? "border-ink bg-ink text-white" : "border-control bg-surface text-ink hover:border-ink",
                    unavailable && !selected && "border-dashed text-ink-3",
                  )}
                >
                  <input type="radio" name={axis.name} value={val} checked={selected} onChange={() => setPicked((s) => ({ ...s, [axis.name]: val }))} className="sr-only" />
                  {val}
                  {unavailable ? <span className="sr-only"> {t("web.buyBox.optionOutOfStock")}</span> : null}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}

      <p className={cn("text-body-sm", out ? "text-danger" : "text-ink-2")} aria-live="polite">
        {out
          ? t("web.buyBox.outOfStockOption")
          : variant.available <= 5
            ? t("web.buyBox.onlyLeft", { count: variant.available, shop: p.store.name })
            : t("web.buyBox.inStockAt", { shop: p.store.name })}
      </p>

      <div ref={actions} className="grid grid-cols-2 gap-3">
        {inCart > 0 ? (
          <Stepper qty={inCart} max={Math.min(variant.available, 10)} label={p.title} onChange={(q) => cart.setQty(variant.id, q)} className="w-full justify-between" />
        ) : (
          <Button variant="secondary" size="lg" disabled={out} onClick={add}>
            {t("web.buyBox.addToCart")}
          </Button>
        )}
        <Button
          size="lg"
          disabled={out}
          onClick={() => {
            if (inCart === 0) add();
            router.push("/cart");
          }}
        >
          {t("web.buyBox.buyNow")}
        </Button>
      </div>
      <StockAlertButtons productId={p.id} variantId={variant.id} outOfStock={out} />
      {inCart > 0 ? (
        <p className="-mt-2 inline-flex items-center gap-1.5 text-body-sm text-ink-2" role="status">
          <Check size={16} weight="bold" aria-hidden className="text-success" /> {t("web.buyBox.inYourCart")}
        </p>
      ) : null}

      {/* Phone buy bar: price + one action, above the tab bar. Replaces the floating cart bar here. */}
      {barVisible ? (
        <div
          className="bar-enter fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t border-line bg-surface/95 px-4 py-2.5 shadow-e3 backdrop-blur lg:hidden"
          style={{ viewTransitionName: "site-cartbar" }}
        >
          <div className="mx-auto flex max-w-xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-caption text-ink-3">{label ?? p.title}</p>
              <p className="text-h3 font-semibold text-ink tabular-nums">{formatINR(variant.pricePaise)}</p>
            </div>
            {out ? (
              <span className="text-body-sm font-medium text-danger">{t("web.product.outOfStock")}</span>
            ) : inCart > 0 ? (
              <>
                <Stepper qty={inCart} max={Math.min(variant.available, 10)} label={p.title} onChange={(q) => cart.setQty(variant.id, q)} />
                <Link href="/cart" className="inline-flex h-11 items-center rounded-sm bg-navy px-4 text-body-sm font-semibold text-white active:scale-[0.97]">
                  {t("nav.cart")}
                </Link>
              </>
            ) : (
              <Button size="lg" onClick={add} aria-label={t("web.buyBox.addTitleToCart", { title: p.title })}>
                {t("web.buyBox.addToCart")}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
