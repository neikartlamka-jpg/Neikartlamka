"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LockSimple } from "@phosphor-icons/react";
import type { AdminCouponDetail, CouponInput, MarketingLookups } from "@toumun/contracts";
import { Button, buttonClass, inputClass } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { money } from "@/lib/format";
import { toast } from "@/components/toast";
import {
  AffixInput,
  apiErrors,
  FormError,
  FormField,
  FormSection,
  RadioCards,
  selectClass,
  type FieldErrors,
} from "./form-kit";
import {
  bpToPercent,
  fromIstInput,
  intOrNull,
  istNow,
  paiseToRupees,
  percentToBp,
  rupeesToPaise,
  toIstInput,
} from "./units";

type Type = CouponInput["type"];
type Scope = CouponInput["scope"];
type Funded = CouponInput["fundedBy"];

/** What the customer saves on an example order, so staff see what the numbers mean. */
function example(type: Type, valueText: string, capText: string, minText: string): string {
  if (type === "free_delivery") return ta("admin.coupons.form.exampleFree");
  const min = rupeesToPaise(minText);
  const order = Math.max(100_000, Number.isFinite(min) && min ? min : 0);
  let saving: number;
  if (type === "percent") {
    const bp = percentToBp(valueText);
    if (!bp || !Number.isFinite(bp)) return ta("admin.coupons.form.exampleEmpty");
    saving = Math.round((order * Math.min(bp, 9000)) / 10_000);
    const cap = rupeesToPaise(capText);
    if (cap && Number.isFinite(cap)) saving = Math.min(saving, cap);
  } else {
    const flat = rupeesToPaise(valueText);
    if (!flat || !Number.isFinite(flat)) return ta("admin.coupons.form.exampleEmpty");
    saving = Math.min(flat, order);
  }
  return ta("admin.coupons.form.example", { order: money(order), saving: money(saving) });
}

/**
 * Create or edit a coupon. Every rule is checked again by the API; its field errors show next to the fields.
 * Once a coupon has been used (`locked`) the code, type and who pays can't change.
 */
export function CouponForm({
  coupon,
  lookups,
}: {
  coupon?: AdminCouponDetail;
  lookups: Pick<MarketingLookups, "categories" | "stores">;
}) {
  const router = useRouter();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const locked = coupon?.locked ?? false;
  const [type, setType] = useState<Type>(coupon?.type ?? "percent");
  const [scope, setScope] = useState<Scope>(coupon?.scope ?? "all");
  const [funded, setFunded] = useState<Funded>(coupon?.fundedBy ?? "platform");
  const [code, setCode] = useState(coupon?.code ?? "");
  const [value, setValue] = useState(
    coupon
      ? coupon.type === "percent"
        ? bpToPercent(coupon.value)
        : coupon.type === "flat"
          ? paiseToRupees(coupon.value)
          : ""
      : "",
  );
  const [cap, setCap] = useState(paiseToRupees(coupon?.maxDiscountPaise ?? null));
  const [min, setMin] = useState(coupon?.minOrderPaise ? paiseToRupees(coupon.minOrderPaise) : "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const errorBox = useRef<HTMLDivElement>(null);

  // A shop can only pay for a coupon on its own items.
  const sellerPays = funded === "seller" && scope === "seller";
  const back = coupon ? `/marketing/coupons/${coupon.id}` : "/marketing/coupons";

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const local: FieldErrors = {};
    const num = (key: string, v: number | null, required = false) => {
      if (v === null && required) local[key] = ta("admin.marketing.required");
      else if (v !== null && !Number.isFinite(v)) local[key] = ta("admin.marketing.notNumber");
      return v;
    };
    const val =
      type === "percent"
        ? num("value", percentToBp(value), true)
        : type === "flat"
          ? num("value", rupeesToPaise(value), true)
          : 0;
    const maxDiscount = type === "percent" ? num("maxDiscountPaise", rupeesToPaise(cap)) : null;
    const minOrder = num("minOrderPaise", rupeesToPaise(min)) ?? 0;
    const limitTotal = num("limitTotal", intOrNull(String(f.get("limitTotal"))));
    const limitPerUser = num("limitPerUser", intOrNull(String(f.get("limitPerUser"))), true);
    const limitPerPhone = num("limitPerPhone", intOrNull(String(f.get("limitPerPhone"))));
    const limitPerDevice = num("limitPerDevice", intOrNull(String(f.get("limitPerDevice"))));
    const validFrom = fromIstInput(String(f.get("validFrom")));
    if (!validFrom) local.validFrom = ta("admin.marketing.dateNeeded");
    const toRaw = String(f.get("validTo") ?? "");
    const validTo = fromIstInput(toRaw);
    if (toRaw && !validTo) local.validTo = ta("admin.marketing.dateNeeded");
    const categoryPath = scope === "category" ? String(f.get("categoryPath") || "") || null : null;
    const storeId = scope === "seller" ? String(f.get("storeId") || "") || null : null;
    if (scope === "category" && !categoryPath)
      local.categoryPath = ta("admin.coupons.form.chooseCategory");
    if (scope === "seller" && !storeId) local.storeId = ta("admin.coupons.form.chooseShop");
    if (Object.keys(local).length) {
      setErrors({ ...local, form: ta("admin.marketing.fixErrors") });
      requestAnimationFrame(() =>
        errorBox.current?.querySelector<HTMLElement>("[role=alert]")?.focus(),
      );
      return;
    }
    const input: CouponInput = {
      code: code.trim().toUpperCase(),
      title: String(f.get("title") ?? "").trim(),
      type,
      value: val ?? 0,
      maxDiscountPaise: maxDiscount,
      minOrderPaise: minOrder,
      fundedBy: sellerPays ? "seller" : "platform",
      scope,
      categoryPath,
      storeId,
      limitTotal,
      limitPerUser: limitPerUser ?? 1,
      limitPerPhone,
      limitPerDevice,
      validFrom: validFrom!,
      validTo,
    };
    setBusy(true);
    setErrors({});
    try {
      const row = await clientApi.admin.couponSave({ id: coupon?.id, coupon: input });
      toast(
        coupon
          ? ta("admin.coupons.form.saved", { code: row.code })
          : ta("admin.coupons.form.created", { code: row.code }),
      );
      router.push(`/marketing/coupons/${row.id}`);
      router.refresh();
    } catch (err) {
      const fe = apiErrors(err);
      setErrors(
        Object.keys(fe).some((k) => k !== "form")
          ? { form: ta("admin.marketing.fixErrors"), ...fe }
          : fe,
      );
      requestAnimationFrame(() =>
        errorBox.current?.querySelector<HTMLElement>("[role=alert]")?.focus(),
      );
    } finally {
      setBusy(false);
    }
  }

  const lockedHint = locked ? (
    <span className="inline-flex items-center gap-1">
      <LockSimple size={12} aria-hidden /> {ta("admin.coupons.form.lockedHint")}
    </span>
  ) : undefined;

  return (
    <form noValidate onSubmit={submit} className="rounded-md border border-line bg-surface">
      <div ref={errorBox}>
        <FormError id={id("form-err")} text={errors.form} />
      </div>

      <FormSection
        id={id("s1")}
        title={ta("admin.coupons.form.sBasics")}
        desc={ta("admin.coupons.form.sBasicsDesc")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("code")}
            label={ta("admin.coupons.form.code")}
            hint={lockedHint ?? ta("admin.coupons.form.codeHint")}
            error={errors.code}
          >
            <input
              name="code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/\s+/g, ""))}
              readOnly={locked}
              maxLength={20}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="XMAS50"
              className={`${inputClass} font-mono tracking-wide uppercase read-only:bg-sunken read-only:text-ink-2`}
            />
          </FormField>
          <FormField
            id={id("title")}
            label={ta("admin.coupons.form.title")}
            hint={ta("admin.coupons.form.titleHint")}
            error={errors.title}
          >
            <input
              name="title"
              defaultValue={coupon?.title}
              maxLength={80}
              autoComplete="off"
              className={inputClass}
            />
          </FormField>
        </div>
      </FormSection>

      <FormSection
        id={id("s2")}
        title={ta("admin.coupons.form.sDiscount")}
        desc={ta("admin.coupons.form.sDiscountDesc")}
      >
        <RadioCards<Type>
          name={id("type")}
          legend={ta("admin.coupons.form.type")}
          value={type}
          onChange={(t) => {
            setType(t);
            setValue("");
          }}
          disabled={locked}
          hint={lockedHint}
          error={errors.type}
          options={[
            {
              value: "percent",
              label: ta("admin.coupons.form.typePercent"),
              desc: ta("admin.coupons.form.typePercentDesc"),
            },
            {
              value: "flat",
              label: ta("admin.coupons.form.typeFlat"),
              desc: ta("admin.coupons.form.typeFlatDesc"),
            },
            {
              value: "free_delivery",
              label: ta("admin.coupons.form.typeFree"),
              desc: ta("admin.coupons.form.typeFreeDesc"),
            },
          ]}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {type !== "free_delivery" ? (
            <FormField
              id={id("value")}
              label={
                type === "percent"
                  ? ta("admin.coupons.form.percent")
                  : ta("admin.coupons.form.amount")
              }
              hint={
                type === "percent"
                  ? ta("admin.coupons.form.percentHint")
                  : ta("admin.coupons.form.amountHint")
              }
              error={errors.value}
            >
              <AffixInput
                prefix={type === "flat" ? "₹" : undefined}
                suffix={type === "percent" ? "%" : undefined}
                inputMode="decimal"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                autoComplete="off"
              />
            </FormField>
          ) : null}
          {type === "percent" ? (
            <FormField
              id={id("cap")}
              label={ta("admin.coupons.form.maxDiscount")}
              hint={ta("admin.coupons.form.maxDiscountHint")}
              error={errors.maxDiscountPaise}
              optional
            >
              <AffixInput
                prefix="₹"
                inputMode="decimal"
                value={cap}
                onChange={(e) => setCap(e.target.value)}
                placeholder={ta("admin.marketing.noLimit")}
                autoComplete="off"
              />
            </FormField>
          ) : null}
          <FormField
            id={id("min")}
            label={ta("admin.coupons.form.minOrder")}
            hint={ta("admin.coupons.form.minOrderHint")}
            error={errors.minOrderPaise}
            optional
          >
            <AffixInput
              prefix="₹"
              inputMode="decimal"
              value={min}
              onChange={(e) => setMin(e.target.value)}
              placeholder="0"
              autoComplete="off"
            />
          </FormField>
        </div>
        <p
          aria-live="polite"
          className="bg-head rounded-sm border border-line px-3 py-2.5 text-body-sm text-ink-2"
        >
          {example(type, value, cap, min)}
        </p>
      </FormSection>

      <FormSection
        id={id("s3")}
        title={ta("admin.coupons.form.sWho")}
        desc={ta("admin.coupons.form.sWhoDesc")}
      >
        <RadioCards<Scope>
          name={id("scope")}
          legend={ta("admin.coupons.form.scope")}
          value={scope}
          onChange={(s) => {
            setScope(s);
            if (s !== "seller" && !locked) setFunded("platform");
          }}
          cols={4}
          error={errors.scope}
          options={[
            {
              value: "all",
              label: ta("admin.coupons.scope.all"),
              desc: ta("admin.coupons.form.scopeAllDesc"),
            },
            {
              value: "category",
              label: ta("admin.coupons.form.scopeCategory"),
              desc: ta("admin.coupons.form.scopeCategoryDesc"),
            },
            {
              value: "seller",
              label: ta("admin.coupons.form.scopeShop"),
              desc: ta("admin.coupons.form.scopeShopDesc"),
            },
            {
              value: "first_order",
              label: ta("admin.coupons.scope.firstOrder"),
              desc: ta("admin.coupons.form.scopeFirstDesc"),
            },
          ]}
        />
        {scope === "category" ? (
          <FormField
            id={id("cat")}
            label={ta("admin.coupons.form.category")}
            error={errors.categoryPath}
          >
            <select
              name="categoryPath"
              defaultValue={coupon?.categoryPath ?? ""}
              className={selectClass}
            >
              <option value="">{ta("admin.coupons.form.chooseCategory")}</option>
              {lookups.categories.map((c) => (
                <option key={c.id} value={c.path}>
                  {`${"\u2003".repeat(Math.max(0, c.depth))}${c.name}`}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}
        {scope === "seller" ? (
          <FormField id={id("shop")} label={ta("admin.coupons.form.shop")} error={errors.storeId}>
            <select name="storeId" defaultValue={coupon?.storeId ?? ""} className={selectClass}>
              <option value="">{ta("admin.coupons.form.chooseShop")}</option>
              {lookups.stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.locality ? `${s.name} (${s.locality})` : s.name}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}
        <RadioCards<Funded>
          name={id("funded")}
          legend={ta("admin.coupons.form.fundedBy")}
          value={sellerPays ? "seller" : "platform"}
          onChange={setFunded}
          disabled={locked}
          cols={2}
          hint={
            lockedHint ?? (scope === "seller" ? undefined : ta("admin.coupons.form.fundedShopOnly"))
          }
          error={errors.fundedBy}
          options={[
            {
              value: "platform",
              label: ta("admin.coupons.paidBy.platform"),
              desc: ta("admin.coupons.form.fundedPlatformDesc"),
            },
            {
              value: "seller",
              label: ta("admin.coupons.paidBy.seller"),
              desc: ta("admin.coupons.form.fundedSellerDesc"),
              disabled: scope !== "seller",
            },
          ]}
        />
      </FormSection>

      <FormSection
        id={id("s4")}
        title={ta("admin.coupons.form.sLimits")}
        desc={ta("admin.coupons.form.sLimitsDesc")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("lt")}
            label={ta("admin.coupons.form.limitTotal")}
            hint={ta("admin.coupons.form.limitTotalHint")}
            error={errors.limitTotal}
            optional
          >
            <input
              name="limitTotal"
              inputMode="numeric"
              defaultValue={coupon?.limitTotal ?? ""}
              placeholder={ta("admin.marketing.noLimit")}
              autoComplete="off"
              className={`${inputClass} num`}
            />
          </FormField>
          <FormField
            id={id("lu")}
            label={ta("admin.coupons.form.limitPerUser")}
            hint={ta("admin.coupons.form.limitPerUserHint")}
            error={errors.limitPerUser}
          >
            <input
              name="limitPerUser"
              inputMode="numeric"
              defaultValue={coupon?.limitPerUser ?? 1}
              autoComplete="off"
              className={`${inputClass} num`}
            />
          </FormField>
          <FormField
            id={id("lp")}
            label={ta("admin.coupons.form.limitPerPhone")}
            hint={ta("admin.coupons.form.limitPerPhoneHint")}
            error={errors.limitPerPhone}
            optional
          >
            <input
              name="limitPerPhone"
              inputMode="numeric"
              defaultValue={coupon?.limitPerPhone ?? ""}
              placeholder={ta("admin.marketing.noLimit")}
              autoComplete="off"
              className={`${inputClass} num`}
            />
          </FormField>
          <FormField
            id={id("ld")}
            label={ta("admin.coupons.form.limitPerDevice")}
            hint={ta("admin.coupons.form.limitPerDeviceHint")}
            error={errors.limitPerDevice}
            optional
          >
            <input
              name="limitPerDevice"
              inputMode="numeric"
              defaultValue={coupon?.limitPerDevice ?? ""}
              placeholder={ta("admin.marketing.noLimit")}
              autoComplete="off"
              className={`${inputClass} num`}
            />
          </FormField>
        </div>
      </FormSection>

      <FormSection
        id={id("s5")}
        title={ta("admin.coupons.form.sDates")}
        desc={ta("admin.coupons.form.sDatesDesc")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("from")}
            label={ta("admin.marketing.starts")}
            hint={ta("admin.coupons.form.fromHint")}
            error={errors.validFrom}
          >
            <input
              type="datetime-local"
              name="validFrom"
              defaultValue={coupon ? toIstInput(coupon.validFrom) : istNow()}
              className={`${inputClass} num`}
            />
          </FormField>
          <FormField
            id={id("to")}
            label={ta("admin.marketing.ends")}
            hint={ta("admin.coupons.form.toHint")}
            error={errors.validTo}
            optional
          >
            <input
              type="datetime-local"
              name="validTo"
              defaultValue={toIstInput(coupon?.validTo)}
              className={`${inputClass} num`}
            />
          </FormField>
        </div>
      </FormSection>

      <div className="bg-head flex flex-col-reverse gap-2 rounded-b-md border-t border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-end md:px-5">
        <Link href={back} className={buttonClass({ variant: "ghost" })}>
          {ta("admin.common.cancel")}
        </Link>
        <Button type="submit" loading={busy}>
          {coupon ? ta("admin.marketing.saveChanges") : ta("admin.coupons.create")}
        </Button>
      </div>
    </form>
  );
}
