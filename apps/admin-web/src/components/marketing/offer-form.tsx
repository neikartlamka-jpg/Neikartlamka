"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  AdminOfferDetail,
  MarketingLookups,
  PickedProduct,
  SpecialOfferInput,
} from "@toumun/contracts";
import { Button, buttonClass, inputClass } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { FieldHint } from "@/components/field-hint";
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
import { ProductPicker } from "./product-picker";
import {
  bpToPercent,
  fromIstInput,
  istNow,
  paiseToRupees,
  percentToBp,
  rupeesToPaise,
  toIstInput,
} from "./units";

type Kind = SpecialOfferInput["kind"];
type Target = SpecialOfferInput["target"];

/** Create or edit a platform special offer. NEIKart pays the discount; shops are paid their normal price. */
export function OfferForm({
  offer,
  lookups,
}: {
  offer?: AdminOfferDetail;
  lookups: Pick<MarketingLookups, "categories">;
}) {
  const router = useRouter();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const [kind, setKind] = useState<Kind>(offer?.kind ?? "percent");
  const [target, setTarget] = useState<Target>(offer?.target ?? "products");
  const [products, setProducts] = useState<PickedProduct[]>(offer?.products ?? []);
  const [value, setValue] = useState(
    offer ? (offer.kind === "percent" ? bpToPercent(offer.value) : paiseToRupees(offer.value)) : "",
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const errorBox = useRef<HTMLDivElement>(null);
  const back = offer ? `/marketing/offers/${offer.id}` : "/marketing/offers";
  const focusError = () =>
    requestAnimationFrame(() =>
      errorBox.current?.querySelector<HTMLElement>("[role=alert]")?.focus(),
    );

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const local: FieldErrors = {};
    const v = kind === "percent" ? percentToBp(value) : rupeesToPaise(value);
    if (v === null) local.value = ta("admin.marketing.required");
    else if (!Number.isFinite(v)) local.value = ta("admin.marketing.notNumber");
    const capRaw = kind === "percent" ? rupeesToPaise(String(f.get("cap") ?? "")) : null;
    if (capRaw !== null && !Number.isFinite(capRaw))
      local.maxDiscountPaise = ta("admin.marketing.notNumber");
    const startsAt = fromIstInput(String(f.get("startsAt")));
    const endsAt = fromIstInput(String(f.get("endsAt")));
    if (!startsAt) local.startsAt = ta("admin.marketing.dateNeeded");
    if (!endsAt) local.endsAt = ta("admin.marketing.dateNeeded");
    const categoryId = target === "category" ? String(f.get("categoryId") || "") || null : null;
    if (target === "category" && !categoryId)
      local.categoryId = ta("admin.coupons.form.chooseCategory");
    if (target === "products" && products.length === 0)
      local.productIds = ta("admin.offers.form.pickProducts");
    if (Object.keys(local).length) {
      setErrors({ ...local, form: ta("admin.marketing.fixErrors") });
      focusError();
      return;
    }
    const input: SpecialOfferInput = {
      title: String(f.get("title") ?? "").trim(),
      kind,
      value: v ?? 0,
      maxDiscountPaise: capRaw,
      target,
      productIds: target === "products" ? products.map((p) => p.id) : [],
      categoryId,
      startsAt: startsAt!,
      endsAt: endsAt!,
    };
    setBusy(true);
    setErrors({});
    try {
      const row = await clientApi.admin.offerSave({ id: offer?.id, offer: input });
      toast(
        offer
          ? ta("admin.offers.form.saved")
          : ta("admin.offers.form.created", { title: row.title }),
      );
      router.push(`/marketing/offers/${row.id}`);
      router.refresh();
    } catch (err) {
      const fe = apiErrors(err);
      setErrors(
        Object.keys(fe).some((k) => k !== "form")
          ? { form: ta("admin.marketing.fixErrors"), ...fe }
          : fe,
      );
      focusError();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={submit} className="rounded-md border border-line bg-surface">
      <div ref={errorBox}>
        <FormError id={id("form-err")} text={errors.form} />
      </div>

      <FormSection
        id={id("s1")}
        title={ta("admin.offers.form.sOffer")}
        desc={ta("admin.offers.form.sOfferDesc")}
      >
        <FormField
          id={id("title")}
          label={ta("admin.offers.form.title")}
          hint={ta("admin.offers.form.titleHint")}
          error={errors.title}
        >
          <input
            name="title"
            defaultValue={offer?.title}
            maxLength={80}
            autoComplete="off"
            className={inputClass}
          />
        </FormField>
        <RadioCards<Kind>
          name={id("kind")}
          legend={ta("admin.coupons.form.type")}
          value={kind}
          onChange={(k) => {
            setKind(k);
            setValue("");
          }}
          cols={2}
          error={errors.kind}
          options={[
            {
              value: "percent",
              label: ta("admin.coupons.form.typePercent"),
              desc: ta("admin.offers.form.percentDesc"),
            },
            {
              value: "flat",
              label: ta("admin.coupons.form.typeFlat"),
              desc: ta("admin.offers.form.flatDesc"),
            },
          ]}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("value")}
            label={
              kind === "percent"
                ? ta("admin.coupons.form.percent")
                : ta("admin.offers.form.amountEach")
            }
            hint={
              kind === "percent"
                ? ta("admin.coupons.form.percentHint")
                : ta("admin.coupons.form.amountHint")
            }
            error={errors.value}
          >
            <AffixInput
              prefix={kind === "flat" ? "₹" : undefined}
              suffix={kind === "percent" ? "%" : undefined}
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              autoComplete="off"
            />
          </FormField>
          {kind === "percent" ? (
            <FormField
              id={id("cap")}
              label={ta("admin.offers.form.maxEach")}
              hint={ta("admin.offers.form.maxEachHint")}
              error={errors.maxDiscountPaise}
              optional
            >
              <AffixInput
                name="cap"
                prefix="₹"
                inputMode="decimal"
                defaultValue={paiseToRupees(offer?.maxDiscountPaise ?? null)}
                placeholder={ta("admin.marketing.noLimit")}
                autoComplete="off"
              />
            </FormField>
          ) : null}
        </div>
        <FieldHint>{ta("admin.offers.whoPays")}</FieldHint>
      </FormSection>

      <FormSection
        id={id("s2")}
        title={ta("admin.offers.form.sTarget")}
        desc={ta("admin.offers.form.sTargetDesc")}
      >
        <RadioCards<Target>
          name={id("target")}
          legend={ta("admin.offers.form.target")}
          value={target}
          onChange={setTarget}
          cols={2}
          error={errors.target}
          options={[
            {
              value: "products",
              label: ta("admin.offers.form.targetProducts"),
              desc: ta("admin.offers.form.targetProductsDesc"),
            },
            {
              value: "category",
              label: ta("admin.offers.form.targetCategory"),
              desc: ta("admin.offers.form.targetCategoryDesc"),
            },
          ]}
        />
        {target === "products" ? (
          <ProductPicker
            label={ta("admin.offers.form.products")}
            value={products}
            onChange={setProducts}
            max={200}
            error={errors.productIds}
          />
        ) : (
          <FormField
            id={id("cat")}
            label={ta("admin.coupons.form.category")}
            hint={ta("admin.offers.form.categoryHint")}
            error={errors.categoryId}
          >
            <select
              name="categoryId"
              defaultValue={offer?.categoryId ?? ""}
              className={selectClass}
            >
              <option value="">{ta("admin.coupons.form.chooseCategory")}</option>
              {lookups.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {`${"\u2003".repeat(Math.max(0, c.depth))}${c.name}`}
                </option>
              ))}
            </select>
          </FormField>
        )}
      </FormSection>

      <FormSection
        id={id("s3")}
        title={ta("admin.coupons.form.sDates")}
        desc={ta("admin.offers.form.sDatesDesc")}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("from")}
            label={ta("admin.marketing.starts")}
            hint={ta("admin.marketing.istHint")}
            error={errors.startsAt}
          >
            <input
              type="datetime-local"
              name="startsAt"
              defaultValue={offer ? toIstInput(offer.startsAt) : istNow()}
              className={`${inputClass} num`}
            />
          </FormField>
          <FormField
            id={id("to")}
            label={ta("admin.marketing.ends")}
            hint={ta("admin.offers.form.endHint")}
            error={errors.endsAt}
          >
            <input
              type="datetime-local"
              name="endsAt"
              defaultValue={offer ? toIstInput(offer.endsAt) : istNow(7)}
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
          {offer ? ta("admin.marketing.saveChanges") : ta("admin.offers.create")}
        </Button>
      </div>
    </form>
  );
}
