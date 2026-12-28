"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  CommissionCalcResult,
  CommissionCategoryOption,
  CommissionSellerOption,
} from "@toumun/contracts";
import { cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { categoryLabel, rupeesToPaise } from "./shared";

/**
 * "A ₹1,000 sale in Grocery by Lalmuanpuii's Store → commission ₹X, GST on commission ₹Y, TCS ₹Z, TDS ₹W, shop
 * gets ₹N" (phase2plan.md 4.7). Asks the API (admin.commission.calculate), which uses checkout's own functions.
 */
export function CommissionCalculator({
  categories,
  sellers,
  initialSeller,
  initialCategory,
}: {
  categories: CommissionCategoryOption[];
  sellers: CommissionSellerOption[];
  initialSeller?: string;
  initialCategory?: string;
}) {
  const id = useId();
  const [amount, setAmount] = useState("1000");
  const [category, setCategory] = useState(initialCategory ?? categories[0]?.path ?? "");
  const [seller, setSeller] = useState(initialSeller ?? "");
  const [when, setWhen] = useState("");
  const [fetched, setResult] = useState<CommissionCalcResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const paise = rupeesToPaise(amount);
  const valid = Boolean(category) && paise !== null && paise >= 100;
  // An amount that can't be priced hides the last answer instead of showing a stale one.
  const result = valid ? fetched : null;
  useEffect(() => {
    if (!category || paise === null || paise < 100) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await clientApi.admin.commission.calculate({
          saleValuePaise: paise,
          categoryPath: category,
          sellerId: seller || null,
          at: when ? new Date(when).toISOString() : null,
        });
        if (n !== seq.current) return;
        setResult(r);
        setError(null);
      } catch (e) {
        if (n !== seq.current) return;
        setError(errorMessage(e, ta("admin.commission.calcError")));
      } finally {
        if (n === seq.current) setBusy(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [paise, category, seller, when]);

  const shopName = sellers.find((s) => s.id === seller)?.name;
  const parts = useMemo(() => {
    if (!result) return [];
    return [
      {
        key: "seller",
        label: ta("admin.commission.calcSellerGets"),
        value: result.sellerGetsPaise,
        cls: "bg-navy",
      },
      {
        key: "commission",
        label: ta("admin.commission.calcCommission"),
        value: result.commissionPaise,
        cls: "bg-thread",
      },
      {
        key: "gst",
        label: ta("admin.commission.calcGst"),
        value: result.gstOnCommissionPaise,
        cls: "bg-warning",
      },
      { key: "tcs", label: ta("admin.commission.calcTcs"), value: result.tcsPaise, cls: "bg-info" },
      {
        key: "tds",
        label: ta("admin.commission.calcTds"),
        value: result.tdsPaise,
        cls: "bg-ink-3",
      },
      // The payment fee shops pay on online orders (docs/adr/017-payment-fee.md), with its GST.
      {
        key: "fee",
        label: ta("admin.commission.calcPaymentFee"),
        value: result.paymentFeePaise + result.gstOnPaymentFeePaise,
        cls: "bg-success",
      },
    ];
  }, [result]);

  const select = cn(inputClass, "pr-8");
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1 lg:col-span-2 xl:col-span-1">
          <label htmlFor={`${id}-amt`} className="text-body-sm font-medium text-ink">
            {ta("admin.commission.calcAmount")}
          </label>
          <input
            id={`${id}-amt`}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={paise === null ? true : undefined}
            className={cn(inputClass, "num")}
          />
        </div>
        <div className="col-span-2 flex flex-col gap-1.5 sm:col-span-1 lg:col-span-2 xl:col-span-1">
          <label htmlFor={`${id}-when`} className="text-body-sm font-medium text-ink">
            {ta("admin.commission.calcWhen")}
          </label>
          <input
            id={`${id}-when`}
            type="datetime-local"
            value={when}
            onChange={(e) => setWhen(e.target.value)}
            aria-describedby={`${id}-when-hint`}
            className={inputClass}
          />
        </div>
        <p id={`${id}-when-hint`} className="col-span-2 -mt-1.5 text-caption text-ink-3">
          {when ? null : `${ta("admin.commission.calcNow")} · `}
          {ta("admin.commission.calcWhenHint")}
        </p>
        <div className="col-span-2 flex flex-col gap-1.5">
          <label htmlFor={`${id}-cat`} className="text-body-sm font-medium text-ink">
            {ta("admin.commission.calcCategory")}
          </label>
          <select
            id={`${id}-cat`}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className={select}
          >
            {categories.map((c) => (
              <option key={c.path} value={c.path}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </div>
        <div className="col-span-2 flex flex-col gap-1.5">
          <label htmlFor={`${id}-shop`} className="text-body-sm font-medium text-ink">
            {ta("admin.commission.calcShop")}
          </label>
          <select
            id={`${id}-shop`}
            value={seller}
            onChange={(e) => setSeller(e.target.value)}
            className={select}
          >
            <option value="">{ta("admin.commission.anyShop")}</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.ownStore ? ` (${ta("admin.commission.ownStoreTag")})` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div
        aria-live="polite"
        aria-busy={busy}
        className={cn("min-h-[16rem] transition-opacity", busy && result ? "opacity-60" : "")}
      >
        {error ? (
          <p
            role="alert"
            className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
          >
            {error}
          </p>
        ) : !category ? (
          <p className="text-body-sm text-ink-3">{ta("admin.commission.calcPickCategory")}</p>
        ) : result ? (
          <div className="bg-head rounded-md border border-line p-4">
            <p className="text-body-sm text-ink">
              {shopName
                ? ta("admin.commission.calcSentence", {
                    amount: money(result.saleValuePaise),
                    category: result.categoryName,
                    shop: shopName,
                  })
                : ta("admin.commission.calcSentenceAny", {
                    amount: money(result.saleValuePaise),
                    category: result.categoryName,
                  })}
            </p>
            <p className="mt-1 text-caption text-ink-3">
              {result.ownStore
                ? ta("admin.commission.calcOwnStore")
                : result.rule
                  ? ta("admin.commission.calcRule", { rule: result.rule.label })
                  : ta("admin.commission.calcNoRule")}
            </p>
            {/* Where the sale goes: one bar, the same colours as the dots below; the numbers carry the meaning. */}
            <div
              className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-sunken"
              role="img"
              aria-label={ta("admin.commission.calcSplit")}
            >
              {parts.map((p) =>
                p.value > 0 ? (
                  <span
                    key={p.key}
                    className={cn("h-full", p.cls)}
                    style={{ width: `${(p.value / result.saleValuePaise) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <dl className="mt-4 flex flex-col gap-2 text-body-sm">
              {parts.slice(1).map((p) => (
                <div key={p.key} className="flex items-baseline justify-between gap-3">
                  <dt className="flex min-w-0 items-center gap-2 text-ink-2">
                    <span
                      aria-hidden="true"
                      className={cn("size-2 shrink-0 rounded-full", p.cls)}
                    />
                    <span className="min-w-0">
                      {p.key === "tcs" && result.seller && !result.seller.gstRegistered
                        ? ta("admin.commission.calcTcsNone")
                        : p.label}
                    </span>
                  </dt>
                  <dd className="num shrink-0 text-ink">
                    {p.value ? `− ${money(p.value)}` : money(0)}
                  </dd>
                </div>
              ))}
              <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-line pt-3">
                <dt className="flex items-center gap-2 font-semibold text-ink">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-navy" />
                  {ta("admin.commission.calcSellerGets")}
                </dt>
                <dd className="num text-h3 font-semibold text-ink">
                  {money(result.sellerGetsPaise)}
                </dd>
              </div>
            </dl>
          </div>
        ) : null}
      </div>
    </div>
  );
}
