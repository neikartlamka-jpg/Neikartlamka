"use client";

import Image from "@/components/img";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import {
  Check,
  CheckCircle,
  CreditCard,
  Lightning,
  MapPin,
  Money,
  Plus,
  Storefront,
  Tag,
  Warning,
  X,
} from "@phosphor-icons/react";
import type { Address } from "@toumun/contracts";
import { Badge, Button, EmptyState, Skeleton, buttonClass, cn, inputClass } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { AddressForm, AddressText, type LocalityOption } from "../account/address-form";
import { useCart } from "../cart";
import { fixCart } from "../cart-view";
import { clientApi, errorMessageFor } from "@/lib/client-api";
import { deviceId } from "@/lib/device-id";
import { Bill } from "./bill";
import { PANEL, SummaryTrust } from "./trust";
import { GuestAuthGate } from "./guest-auth-gate";
import { useQuote } from "./use-quote";
import { richMessage } from "@/lib/rich-text";
import { arrivalIn } from "@/lib/format";
import { usePayment } from "./use-payment";
import { useLocale, useT } from "@toumun/i18n/react";

/** Moves focus to a field that appears after the user acts (next step, opened form). */
const focusOnMount = (el: HTMLElement | null) => el?.focus();

type Method = "online" | "cod";

export function Checkout({
  addresses: initial,
  localities,
  me: initialMe,
}: {
  addresses: Address[];
  localities: LocalityOption[];
  me: { name: string; phone: string | null } | null;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const cart = useCart();
  const { pay, dialog } = usePayment();

  const [me, setMe] = useState(initialMe);
  const [addresses, setAddresses] = useState(initial);
  const [addressId, setAddressId] = useState<string | null>(
    initial.find((a) => a.isDefault)?.id ?? initial[0]?.id ?? null,
  );
  const [choosing, setChoosing] = useState(false);
  const [adding, setAdding] = useState(initial.length === 0);
  const [method, setMethod] = useState<Method>("online");
  const [coupon, setCoupon] = useState<string | undefined>(undefined);
  const [couponOpen, setCouponOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [hasName, setHasName] = useState(Boolean(initialMe?.name));

  const lines = cart.lines.map((l) => ({ variantId: l.variantId, qty: l.qty }));
  const { quote, loading, error } = useQuote(
    cart.ready && addressId
      ? { lines, couponCode: coupon, paymentMethod: method, addressId }
      : null,
  );
  const address = addresses.find((a) => a.id === addressId) ?? null;

  // While an order is being placed and paid, the cart is already cleared: keep this screen (and the payment window) up.
  if (cart.ready && cart.lines.length === 0 && !placing) {
    return (
      <EmptyState
        className={PANEL}
        title={t("cart.empty")}
        body={t("web.checkout.emptyBody")}
        action={
          <Link href="/" className={buttonClass()}>
            {t("cart.startShopping")}
          </Link>
        }
      />
    );
  }

  if (!me) {
    return (
      <div className={cn(PANEL, "max-w-md mx-auto w-full p-5 sm:p-6")}>
        <h2 className="mb-1 text-h3 font-semibold text-ink">{t("cart.signInToCheckout")}</h2>
        <p className="mb-6 text-body-sm text-ink-2">
          {t("web.checkout.guestIntro")}
        </p>
        <GuestAuthGate
          onReady={async () => {
            const fresh = await clientApi.account.me({});
            if (fresh) {
              setMe({ name: fresh.name, phone: fresh.phone });
              setHasName(Boolean(fresh.name));
            }
          }}
        />
      </div>
    );
  }

  const lineIssues = quote?.stores.some((s) => s.lines.some((l) => l.problem)) ?? false;
  // A bad offer code is shown next to the code box and simply not applied; it never blocks the order.
  const couponInvalid = Boolean(coupon && quote?.problems.some((p) => p.includes(coupon)));
  const problems = quote?.problems.filter((p) => !coupon || !p.includes(coupon)) ?? [];
  const blocked =
    !quote ||
    !address ||
    loading ||
    problems.length > 0 ||
    lineIssues ||
    (method === "cod" && !quote.cod.allowed);

  async function place() {
    if (!quote || !address) return;
    setPlacing(true);
    setPlaceError(null);
    try {
      const r = await clientApi.checkout.place({
        lines,
        couponCode: quote.couponCode ?? undefined,
        paymentMethod: method,
        addressId: address.id,
        idempotencyKey,
        deviceId: deviceId(),
      });
      // The order exists and stock is held for it, so the cart is done either way.
      cart.clear();
      if (r.payment) {
        const result = await pay(r.payment, r.orderId);
        if (result.status === "failed") {
          router.push(`/orders/${r.orderId}?payment=failed`);
          return;
        }
        router.push(
          `/orders/${r.orderId}?${result.status === "paid" ? "placed=1" : "payment=pending"}`,
        );
        return;
      }
      router.push(`/orders/${r.orderId}?placed=1`);
    } catch (e) {
      setPlaceError(errorMessageFor(t)(e));
      setPlacing(false);
    }
  }

  const placeLabel = quote
    ? method === "online"
      ? t("checkout.payAmount", { amount: formatINR(quote.totalPaise) })
      : t("checkout.placeOrderAmount", { amount: formatINR(quote.totalPaise) })
    : t("checkout.placeOrder");

  return (
    <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-4">
      {dialog}
      <div className="flex min-w-0 flex-col gap-3">
        {/* 1. Address */}
        <Section
          n={1}
          title={t("checkout.address")}
          icon={MapPin}
          done={Boolean(address) && !adding && !choosing}
        >
          {adding ? (
            <AddressForm
              localities={localities}
              defaults={me}
              onSaved={async (a) => {
                setAddresses((xs) => [a, ...xs.map((x) => ({ ...x, isDefault: false }))]);
                setAddressId(a.id);
                setAdding(false);
                setChoosing(false);
                // Guest checkout skips "what should we call you" — the account's name comes from here instead.
                if (!hasName) {
                  await clientApi.account.updateName({ name: a.name });
                  setHasName(true);
                }
              }}
              onCancel={addresses.length ? () => setAdding(false) : undefined}
            />
          ) : choosing ? (
            <fieldset>
              <legend className="sr-only">{t("web.checkout.chooseAddress")}</legend>
              <div className="grid gap-3">
                {addresses.map((a) => (
                  <label
                    key={a.id}
                    className={cn(
                      "flex cursor-pointer gap-3 rounded-sm border p-4 has-checked:border-navy has-checked:bg-navy-subtle/60",
                      a.serviceable
                        ? "border-line hover:border-ink"
                        : "cursor-not-allowed border-line opacity-60",
                    )}
                  >
                    <input
                      type="radio"
                      name="address"
                      value={a.id}
                      checked={a.id === addressId}
                      disabled={!a.serviceable}
                      onChange={() => {
                        setAddressId(a.id);
                        setChoosing(false);
                      }}
                      className="mt-1 size-4 accent-navy"
                    />
                    <span className="text-body-sm">
                      <span className="mb-1 flex items-center gap-2 font-semibold text-ink">
                        {a.label}{" "}
                        {!a.serviceable ? <Badge tone="warning">{t("web.checkout.notDeliveringYet")}</Badge> : null}
                      </span>
                      <AddressText a={a} />
                    </span>
                  </label>
                ))}
              </div>
              <Button variant="ghost" className="mt-3 -ml-3" onClick={() => setAdding(true)}>
                <Plus size={18} aria-hidden /> {t("web.checkout.addAddress")}
              </Button>
            </fieldset>
          ) : address ? (
            <div className="flex items-start justify-between gap-4">
              <p className="text-body-sm">
                <span className="mb-1 block text-caption font-semibold text-ink-3">
                  {address.label}
                </span>
                <AddressText a={address} />
              </p>
              <Button variant="secondary" size="sm" onClick={() => setChoosing(true)}>
                {t("web.checkout.change")}
              </Button>
            </div>
          ) : null}
        </Section>

        {/* 2. Payment */}
        <Section n={2} title={t("checkout.payment")} icon={CreditCard}>
          <fieldset>
            <legend className="sr-only">{t("web.checkout.choosePayment")}</legend>
            <div className="grid gap-3">
              <PayOption
                checked={method === "online"}
                onChange={() => setMethod("online")}
                icon={CreditCard}
                title={t("checkout.online")}
                note={t("web.checkout.onlineNote")}
                badge={t("web.checkout.fastest")}
              />
              <PayOption
                checked={method === "cod"}
                onChange={() => setMethod("cod")}
                icon={Money}
                title={t("checkout.cod")}
                note={
                  quote && !quote.cod.allowed
                    ? (quote.cod.reason ?? t("web.checkout.codNotAvailable"))
                    : quote && quote.codFeePaise > 0
                      ? t("web.checkout.codNoteFee", { fee: formatINR(quote.codFeePaise) })
                      : t("web.checkout.codNote")
                }
                disabled={Boolean(quote && !quote.cod.allowed)}
              />
            </div>
          </fieldset>
        </Section>
        {/* 3. Review */}
        <Section
          n={3}
          title={
            quote
              ? t("web.checkout.reviewItemsCount", { count: quote.itemCount })
              : t("web.checkout.reviewItems")
          }
          icon={Storefront}
        >
          {!quote ? (
            <Skeleton className="h-28" />
          ) : (
            <div className="flex flex-col gap-5">
              {lineIssues ? (
                <div
                  role="status"
                  className="flex flex-col gap-3 rounded-sm bg-warning-subtle p-3 sm:flex-row sm:items-center"
                >
                  <Warning size={20} aria-hidden className="shrink-0 text-warning" />
                  <p className="flex-1 text-body-sm text-ink">
                    {t("web.checkout.itemsChanged")}
                  </p>
                  <Button size="sm" variant="secondary" onClick={() => fixCart(cart, quote)}>
                    {t("cart.update")}
                  </Button>
                </div>
              ) : null}
              {quote.stores.map((s) => (
                <div key={s.storeId}>
                  <p className="flex flex-wrap items-baseline gap-x-2 text-body-sm">
                    <span className="font-semibold text-ink">{s.name}</span>
                    {s.deliverable && s.express ? (
                      <span className="inline-flex items-center gap-1 rounded-xs bg-navy-subtle px-1.5 py-0.5 text-caption font-semibold text-navy">
                        <Lightning size={12} weight="fill" aria-hidden /> {t("cart.express")}
                      </span>
                    ) : (
                      <span className="text-caption text-ink-3">
                        {s.deliverable ? arrivalIn(locale, s.etaShort, t) : t("cart.notDeliverable")}
                      </span>
                    )}
                  </p>
                  <ul className="mt-2 divide-y divide-line">
                    {s.lines.map((l) => (
                      <li key={l.variantId} className="flex items-center gap-3 py-2.5">
                        <span className="relative size-12 shrink-0 overflow-hidden rounded-sm bg-sunken">
                          {l.imageKey ? (
                            <Image
                              src={l.imageKey}
                              alt=""
                              fill
                              sizes="48px"
                              className="object-cover"
                            />
                          ) : null}
                        </span>
                        <span className="min-w-0 flex-1 text-body-sm">
                          <span className="line-clamp-1 text-ink">{l.title}</span>
                          <span className="block text-caption text-ink-3">
                            {l.variantLabel ? `${l.variantLabel} · ` : ""}
                            {t("web.order.qty", { qty: l.qty })}
                            {l.condition
                              ? ` · ${t("web.checkout.secondHandCondition", {
                                  condition: t(`condition.${l.condition}`).toLowerCase(),
                                })}`
                              : ""}
                          </span>
                          {l.offer ? (
                            <span className="block text-caption text-success">{l.offer.title}</span>
                          ) : null}
                          {l.problem ? (
                            <span className="block text-caption font-medium text-danger">
                              {l.problem}
                            </span>
                          ) : null}
                        </span>
                        <span className="text-body-sm font-medium text-ink tabular-nums">
                          {formatINR(l.lineTotalPaise)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <Link
                href="/cart"
                className="inline-flex min-h-11 items-center self-start text-body-sm font-medium text-navy hover:underline lg:min-h-9"
              >
                {t("web.checkout.editCart")}
              </Link>
            </div>
          )}
        </Section>
      </div>

      {/* Summary */}
      <aside aria-labelledby="bill" className="flex flex-col gap-3 lg:sticky lg:top-32">
        <div className={cn(PANEL, "p-4")}>
          <CouponBox
            applied={quote?.couponCode ?? null}
            message={
              coupon && quote?.couponMessage
                ? quote.couponMessage
                : couponInvalid
                  ? t("web.checkout.couponInvalid", { code: coupon ?? "" })
                  : null
            }
            open={couponOpen}
            onOpen={() => setCouponOpen(true)}
            onApply={(c) => setCoupon(c)}
            onRemove={() => {
              setCoupon(undefined);
              setCouponOpen(false);
            }}
          />
        </div>
        <div className={cn(PANEL, "p-5")}>
          <h2
            id="bill"
            className="-mx-5 -mt-5 mb-4 border-b border-line px-5 py-3.5 text-body-sm font-semibold text-ink-2"
          >
            {t("web.cart.priceDetails")}
          </h2>
          {quote ? (
            <Bill quote={quote} paymentMethod={method} stale={loading} />
          ) : address ? (
            <Skeleton className="h-40" />
          ) : (
            <p className="text-body-sm text-ink-2">
              {t("web.checkout.addAddressForTotal")}
            </p>
          )}
          {error ? (
            <p role="alert" className="mt-3 text-body-sm text-danger">
              {error}
            </p>
          ) : null}
          {problems.length ? (
            <ul className="mt-4 space-y-1.5 text-body-sm text-danger">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          {placeError ? (
            <p
              role="alert"
              className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
            >
              {placeError}
            </p>
          ) : null}
          <div className="mt-5 hidden lg:block">
            <Button size="lg" full loading={placing} disabled={blocked} onClick={place}>
              {placeLabel}
            </Button>
          </div>
          <p className="mt-3 text-caption text-ink-3">
            {richMessage(t, "web.checkout.agreeTerms", {
              terms: (
                <Link href="/legal/terms" className="underline">
                  {t("web.checkout.terms")}
                </Link>
              ),
              policy: (
                <Link href="/legal/cancellation" className="underline">
                  {t("web.checkout.cancellationPolicy")}
                </Link>
              ),
            })}
          </p>
        </div>
        <div className={cn(PANEL, "p-5")}>
          <SummaryTrust />
        </div>
      </aside>

      {/* Phone: the action stays in reach at the bottom (checkout has no tab bar). */}
      <div aria-hidden="true" className="h-20 lg:hidden" />
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] shadow-e3 lg:hidden">
        <div className="max-w-xl mx-auto flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-caption text-ink-3">
              {method === "online" ? t("checkout.payingOnline") : t("checkout.cod")}
            </p>
            <p className="text-h3 font-semibold text-ink tabular-nums">
              {quote ? formatINR(quote.totalPaise) : "—"}
            </p>
          </div>
          <Button size="lg" loading={placing} disabled={blocked} onClick={place}>
            {method === "online" ? t("checkout.payNow") : t("checkout.placeOrder")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Section({
  n,
  title,
  icon: Icon,
  done = false,
  children,
}: {
  n: number;
  title: string;
  icon: typeof MapPin;
  done?: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section aria-labelledby={`step-${n}`} className={cn(PANEL, "overflow-hidden")}>
      <h2
        id={`step-${n}`}
        className="flex items-center gap-3 border-b border-line bg-canvas/60 px-4 py-3 text-body font-semibold text-ink sm:px-5"
      >
        <span
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-caption font-semibold tabular-nums",
            done ? "bg-success text-white" : "bg-navy text-white",
          )}
        >
          {done ? <Check size={14} weight="bold" aria-hidden /> : n}
          <span className="sr-only">{done ? t("web.checkout.stepDone", { n }) : t("web.checkout.step", { n })}</span>
        </span>
        <span className="flex-1">{title}</span>
        <Icon size={20} aria-hidden className="text-ink-3" />
      </h2>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

function PayOption({
  checked,
  onChange,
  icon: Icon,
  title,
  note,
  badge,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  icon: typeof MapPin;
  title: string;
  note: string;
  badge?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex gap-3 rounded-sm border p-4 transition-colors has-checked:border-navy has-checked:bg-navy-subtle/60",
        disabled
          ? "cursor-not-allowed border-line opacity-60"
          : "cursor-pointer border-line hover:border-ink",
      )}
    >
      <input
        type="radio"
        name="payment"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        className="mt-1 size-4 accent-navy"
      />
      <Icon size={22} aria-hidden className="mt-0.5 shrink-0 text-navy" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-body-sm font-semibold text-ink">
          {title} {badge ? <Badge tone="navy">{badge}</Badge> : null}
        </span>
        <span className="mt-0.5 block text-caption text-ink-2">{note}</span>
      </span>
    </label>
  );
}

function CouponBox({
  applied,
  message,
  open,
  onOpen,
  onApply,
  onRemove,
}: {
  applied: string | null;
  message: string | null;
  open: boolean;
  onOpen: () => void;
  onApply: (code: string) => void;
  onRemove: () => void;
}) {
  const t = useT();
  if (applied) {
    return (
      <div className="flex items-center gap-3">
        <CheckCircle size={22} weight="fill" aria-hidden className="shrink-0 text-success" />
        <p className="flex-1 text-body-sm text-ink-2">
          {richMessage(t, "web.checkout.couponApplied", {
            code: <span className="font-semibold text-ink">{applied}</span>,
          })}
        </p>
        <button
          type="button"
          onClick={onRemove}
          aria-label={t("web.checkout.removeCode", { code: applied })}
          className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-sunken"
        >
          <X size={18} aria-hidden />
        </button>
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 text-left">
        <Tag size={22} aria-hidden className="text-ink" />
        <span className="flex-1 text-body-sm font-medium text-ink">{t("web.checkout.applyOfferCode")}</span>
        <Plus size={18} aria-hidden className="text-ink-2" />
      </button>
    );
  }
  return (
    <form
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const c = String(new FormData(e.currentTarget).get("code") ?? "")
          .trim()
          .toUpperCase();
        if (c) onApply(c);
      }}
    >
      <label htmlFor="coupon" className="text-body-sm font-medium text-ink">
        {t("web.checkout.offerCode")}
      </label>
      <div className="mt-1.5 flex gap-2">
        <input
          id="coupon"
          name="code"
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={20}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? "coupon-error" : undefined}
          className={cn(inputClass, "uppercase")}
          ref={focusOnMount}
        />
        <Button type="submit" variant="secondary">
          {t("web.checkout.apply")}
        </Button>
      </div>
      {message ? (
        <p id="coupon-error" className="mt-1.5 text-body-sm text-danger">
          {message}
        </p>
      ) : (
        <p className="mt-1.5 text-caption text-ink-3">
          {t("web.checkout.offerCodeHelp")}
        </p>
      )}
    </form>
  );
}
