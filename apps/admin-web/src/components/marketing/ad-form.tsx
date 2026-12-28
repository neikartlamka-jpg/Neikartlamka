"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Megaphone } from "@phosphor-icons/react";
import type {
  AdInput,
  AdKind,
  AdminAdRow,
  MarketingLookups,
  PickedProduct,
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
  AD_PLACEMENT_LABEL,
  fromIstInput,
  istNow,
  paiseToRupees,
  rupeesToPaise,
  toIstInput,
} from "./units";

/** Create or edit a paid placement sold by hand. The price is recorded only (no billing yet). */
export function AdForm({
  ad,
  product,
  lookups,
}: {
  ad?: AdminAdRow;
  /** The advertised product when editing a featured-product advert. */
  product?: PickedProduct | null;
  lookups: MarketingLookups;
}) {
  const router = useRouter();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const [kind, setKind] = useState<AdKind>(ad?.kind ?? "banner");
  const [picked, setPicked] = useState<PickedProduct[]>(product ? [product] : []);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const errorBox = useRef<HTMLDivElement>(null);
  const back = ad ? `/marketing/ads/${ad.id}` : "/marketing/ads";
  const focusError = () =>
    requestAnimationFrame(() =>
      errorBox.current?.querySelector<HTMLElement>("[role=alert]")?.focus(),
    );

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const local: FieldErrors = {};
    const pick = (name: string) => String(f.get(name) || "") || null;
    const bannerId = kind === "banner" ? pick("bannerId") : null;
    const productId = kind === "featured_product" ? (picked[0]?.id ?? null) : null;
    const sellerId = kind === "featured_seller" ? pick("sellerId") : null;
    const brandId = kind === "featured_brand" ? pick("brandId") : null;
    if (kind === "banner" && !bannerId) local.bannerId = ta("admin.ads.form.chooseBanner");
    if (kind === "featured_product" && !productId)
      local.productId = ta("admin.ads.form.chooseProduct");
    if (kind === "featured_seller" && !sellerId)
      local.sellerId = ta("admin.coupons.form.chooseShop");
    if (kind === "featured_brand" && !brandId) local.brandId = ta("admin.ads.form.chooseBrand");
    const startsAt = fromIstInput(String(f.get("startsAt")));
    const endsAt = fromIstInput(String(f.get("endsAt")));
    if (!startsAt) local.startsAt = ta("admin.marketing.dateNeeded");
    if (!endsAt) local.endsAt = ta("admin.marketing.dateNeeded");
    const price = rupeesToPaise(String(f.get("price") ?? ""));
    if (price === null) local.pricePaise = ta("admin.marketing.required");
    else if (!Number.isFinite(price)) local.pricePaise = ta("admin.marketing.notNumber");
    if (Object.keys(local).length) {
      setErrors({ ...local, form: ta("admin.marketing.fixErrors") });
      focusError();
      return;
    }
    const notes = String(f.get("notes") ?? "").trim();
    const input: AdInput = {
      kind,
      title: String(f.get("title") ?? "").trim(),
      bannerId,
      productId,
      sellerId,
      brandId,
      startsAt: startsAt!,
      endsAt: endsAt!,
      pricePaise: price ?? 0,
      notes: notes || null,
    };
    setBusy(true);
    setErrors({});
    try {
      const row = await clientApi.admin.adSave({ id: ad?.id, ad: input });
      toast(ad ? ta("admin.ads.form.saved") : ta("admin.ads.form.created", { title: row.title }));
      router.push(`/marketing/ads/${row.id}`);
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
      <p className="bg-head mx-4 mt-4 flex items-start gap-2 rounded-sm border border-line px-3 py-2.5 text-body-sm text-ink-2 md:mx-5">
        <Megaphone size={18} aria-hidden className="mt-0.5 shrink-0 text-navy" />
        {ta("admin.ads.sponsoredNote")}
      </p>

      <FormSection
        id={id("s1")}
        title={ta("admin.ads.form.sWhat")}
        desc={ta("admin.ads.form.sWhatDesc")}
      >
        <RadioCards<AdKind>
          name={id("kind")}
          legend={ta("admin.ads.form.kind")}
          value={kind}
          onChange={setKind}
          cols={4}
          error={errors.kind}
          options={[
            {
              value: "banner",
              label: ta("admin.ads.kind.banner"),
              desc: AD_PLACEMENT_LABEL.home_banners,
            },
            {
              value: "featured_product",
              label: ta("admin.ads.kind.product"),
              desc: AD_PLACEMENT_LABEL.home_products,
            },
            {
              value: "featured_seller",
              label: ta("admin.ads.kind.shop"),
              desc: AD_PLACEMENT_LABEL.home_shops,
            },
            {
              value: "featured_brand",
              label: ta("admin.ads.kind.brand"),
              desc: ta("admin.ads.form.brandDesc"),
            },
          ]}
        />
        {kind === "banner" ? (
          <div className="min-w-0">
            <FormField
              id={id("banner")}
              label={ta("admin.ads.form.banner")}
              hint={ta("admin.ads.form.bannerHint")}
              error={errors.bannerId}
            >
              <select name="bannerId" defaultValue={ad?.bannerId ?? ""} className={selectClass}>
                <option value="">{ta("admin.ads.form.chooseBanner")}</option>
                {lookups.banners.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.live ? b.title : ta("admin.ads.form.bannerNotLive", { title: b.title })}
                  </option>
                ))}
              </select>
            </FormField>
            <Link
              href="/website/banners"
              className="mt-2 inline-flex min-h-11 items-center text-body-sm font-medium text-navy hover:underline"
            >
              {ta("admin.ads.form.createBanner")}
            </Link>
          </div>
        ) : null}
        {kind === "featured_product" ? (
          <ProductPicker
            label={ta("admin.ads.form.product")}
            value={picked}
            onChange={setPicked}
            max={1}
            error={errors.productId}
          />
        ) : null}
        {kind === "featured_seller" ? (
          <FormField id={id("shop")} label={ta("admin.coupons.form.shop")} error={errors.sellerId}>
            <select name="sellerId" defaultValue={ad?.sellerId ?? ""} className={selectClass}>
              <option value="">{ta("admin.coupons.form.chooseShop")}</option>
              {lookups.stores.map((s) => (
                <option key={s.id} value={s.sellerId}>
                  {s.locality ? `${s.name} (${s.locality})` : s.name}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}
        {kind === "featured_brand" ? (
          <FormField
            id={id("brand")}
            label={ta("admin.ads.form.brand")}
            hint={ta("admin.ads.form.brandHint")}
            error={errors.brandId}
          >
            <select name="brandId" defaultValue={ad?.brandId ?? ""} className={selectClass}>
              <option value="">{ta("admin.ads.form.chooseBrand")}</option>
              {lookups.brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}
        <FormField
          id={id("title")}
          label={ta("admin.ads.form.title")}
          hint={ta("admin.ads.form.titleHint")}
          error={errors.title}
        >
          <input
            name="title"
            defaultValue={ad?.title}
            maxLength={80}
            autoComplete="off"
            className={inputClass}
          />
        </FormField>
      </FormSection>

      <FormSection
        id={id("s2")}
        title={ta("admin.ads.form.sDeal")}
        desc={ta("admin.ads.form.sDealDesc")}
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
              defaultValue={ad ? toIstInput(ad.startsAt) : istNow()}
              className={`${inputClass} num`}
            />
          </FormField>
          <FormField
            id={id("to")}
            label={ta("admin.marketing.ends")}
            hint={ta("admin.ads.form.endHint")}
            error={errors.endsAt}
          >
            <input
              type="datetime-local"
              name="endsAt"
              defaultValue={ad ? toIstInput(ad.endsAt) : istNow(30)}
              className={`${inputClass} num`}
            />
          </FormField>
          <FormField
            id={id("price")}
            label={ta("admin.ads.form.price")}
            hint={ta("admin.ads.form.priceHint")}
            error={errors.pricePaise}
          >
            <AffixInput
              name="price"
              prefix="₹"
              inputMode="decimal"
              defaultValue={paiseToRupees(ad?.pricePaise ?? null)}
              autoComplete="off"
            />
          </FormField>
        </div>
        <FormField
          id={id("notes")}
          label={ta("admin.ads.form.notes")}
          hint={ta("admin.ads.form.notesHint")}
          error={errors.notes}
          optional
        >
          <textarea
            name="notes"
            rows={3}
            maxLength={500}
            defaultValue={ad?.notes ?? ""}
            className="w-full rounded-sm border border-control bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-3 hover:border-ink aria-invalid:border-danger"
          />
        </FormField>
        <FieldHint>{ta("admin.ads.noBilling")}</FieldHint>
      </FormSection>

      <div className="bg-head flex flex-col-reverse gap-2 rounded-b-md border-t border-line px-4 py-3 sm:flex-row sm:items-center sm:justify-end md:px-5">
        <Link href={back} className={buttonClass({ variant: "ghost" })}>
          {ta("admin.common.cancel")}
        </Link>
        <Button type="submit" loading={busy}>
          {ad ? ta("admin.marketing.saveChanges") : ta("admin.ads.create")}
        </Button>
      </div>
    </form>
  );
}
