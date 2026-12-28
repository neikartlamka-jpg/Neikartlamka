"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Camera, Images, Plus, Trash, X } from "@phosphor-icons/react";
import type { LegalInput, ProductCondition, ProductForEdit } from "@toumun/contracts";
import { CONDITION_LABEL, isValidImei, LEGAL_FIELDS, PRODUCT_CONDITIONS, SPEC_SUGGESTIONS } from "@toumun/contracts/constants";
import { madeToOrderDaysError } from "@toumun/domain";
import { Button, cn, Field, inputClass, Spinner } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { uploadFile } from "@/lib/upload";
import { ts } from "@toumun/i18n/seller";

export interface CategoryOption {
  id: string;
  name: string;
  parent: string;
  isSecondHand: boolean;
  requiresLegalMetrology?: boolean;
  isPhone?: boolean;
  lastUsedAt?: string | null;
}

type Errors = Record<string, string | undefined>;
interface SpecRow {
  id: number;
  label: string;
  value: string;
}
interface VariantRow {
  id: number;
  size: string;
  colour: string;
  sku: string;
  price: string;
  mrp: string;
  stock: string;
}

const MAX_PHOTOS = 6;
const MAX_SPECS = 30;
const EMPTY_LEGAL: LegalInput = {
  manufacturer: "",
  packer: "",
  importer: "",
  netQuantity: "",
  mfgMonthYear: "",
  bestBefore: "",
  consumerCare: "",
};
const toPaise = (v: string) => Math.round(Number(v.replace(/[^\d.]/g, "")) * 100);
const rupees = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
let nextId = 1;
const uid = () => nextId++;

/** "material" → "Material" for the suggested keys; anything else is shown as typed. */
const labelOfKey = (key: string) =>
  SPEC_SUGGESTIONS.find((s) => s.key.toLowerCase() === key.toLowerCase())?.label ?? key;
/** The suggestion's key when the seller picked one of the suggested labels, else their own label. */
const keyOfLabel = (label: string) =>
  SPEC_SUGGESTIONS.find((s) => s.label.toLowerCase() === label.trim().toLowerCase())?.key ??
  label.trim();

const specRows = (specs: { key: string; value: string }[]) =>
  specs.map((s) => ({ id: uid(), label: labelOfKey(s.key), value: s.value }));

/**
 * Add a product, or edit one: photos first (that is what sells), then the few facts a customer needs.
 * When editing, price, stock and sizes are changed in the variants panel, where they apply at once.
 */
export function ProductForm({
  categories,
  product,
}: {
  categories: CategoryOption[];
  product?: ProductForEdit;
}) {
  const router = useRouter();
  const editing = Boolean(product);
  const live = product?.status === "active" || product?.status === "archived";
  const intent = useRef<"draft" | "submit">("submit");

  const [photos, setPhotos] = useState<string[]>(product?.imageKeys ?? []);
  const [uploading, setUploading] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<"draft" | "submit" | null>(null);
  const [brandNames, setBrandNames] = useState<string[]>([]);

  const [title, setTitle] = useState(product?.title ?? "");
  const [brand, setBrand] = useState(product?.brand ?? "");
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? "");
  const [description, setDescription] = useState(product?.description ?? "");
  const [specs, setSpecs] = useState<SpecRow[]>(() => specRows(product?.specs ?? []));
  const [legal, setLegal] = useState<LegalInput>({ ...EMPTY_LEGAL, ...product?.legal });
  const [country, setCountry] = useState(product?.countryOfOrigin ?? "India");
  // Made to order: customers see "Ready in N days, then delivered" instead of a same-day time.
  const [madeToOrder, setMadeToOrder] = useState(product?.madeToOrderDays != null);
  const [leadDays, setLeadDays] = useState(
    product?.madeToOrderDays != null ? String(product.madeToOrderDays) : "",
  );

  const sh = product?.secondHand;
  const [condition, setCondition] = useState<ProductCondition | "">(sh?.condition ?? "");
  const [conditionNote, setConditionNote] = useState(sh?.conditionNote ?? "");
  const [priceWhenNew, setPriceWhenNew] = useState(
    sh?.priceWhenNewPaise ? rupees(sh.priceWhenNewPaise) : "",
  );
  const [billBox, setBillBox] = useState(sh?.hasBillAndBox ?? false);
  const [ownership, setOwnership] = useState(false);
  const [usedAge, setUsedAge] = useState(sh?.usedAge ?? "");
  const [warrantyLeft, setWarrantyLeft] = useState(sh?.warrantyLeft ?? "");
  const [imei, setImei] = useState(sh?.imei ?? "");

  // New products only: the first variant, then any more sizes or colours.
  const [price, setPrice] = useState("");
  const [mrp, setMrp] = useState("");
  const [stock, setStock] = useState("1");
  const [variantLabel, setVariantLabel] = useState("");
  const [colour, setColour] = useState("");
  const [sku, setSku] = useState("");
  const [more, setMore] = useState<VariantRow[]>([]);

  // Existing brands, so sellers pick "Kitchen Pro" instead of typing a new spelling of it.
  useEffect(() => {
    let alive = true;
    clientApi.catalog
      .brands({ q: "" })
      .then((r) => alive && setBrandNames(r.map((b) => b.name)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const category = categories.find((c) => c.id === categoryId);
  const used = category?.isSecondHand ?? false;
  const legalRequired = category?.requiresLegalMetrology ?? false;
  const phone = used && (category?.isPhone ?? false);

  const recent = categories
    .filter((c) => c.lastUsedAt)
    .sort((a, b) => (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? ""))
    .slice(0, 5);
  const groups = new Map<string, CategoryOption[]>();
  for (const c of categories)
    groups.set(c.parent || ts("seller.products.categoryOther"), [
      ...(groups.get(c.parent || ts("seller.products.categoryOther")) ?? []),
      c,
    ]);

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_PHOTOS - photos.length - uploading;
    const picked = [...files].slice(0, Math.max(0, room));
    setErrors((e) => ({
      ...e,
      photos:
        files.length > room
          ? ts("seller.products.photosTooMany", { max: MAX_PHOTOS, count: Math.max(0, room) })
          : undefined,
    }));
    setUploading((n) => n + picked.length);
    for (const file of picked) {
      try {
        const { key } = await uploadFile<{ key: string }>("/upload/image", file);
        setPhotos((p) => [...p, key]);
      } catch (err) {
        setErrors((e) => ({ ...e, photos: errorMessage(err) }));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  /** Fills the form from one of the shop's own products. Photos and SKUs are never copied. */
  function copyFrom(p: ProductForEdit) {
    setTitle(p.title);
    setBrand(p.brand);
    setCategoryId(p.categoryId);
    setDescription(p.description);
    setSpecs(specRows(p.specs));
    setLegal({ ...EMPTY_LEGAL, ...p.legal });
    setCountry(p.countryOfOrigin);
    setMadeToOrder(p.madeToOrderDays != null);
    setLeadDays(p.madeToOrderDays != null ? String(p.madeToOrderDays) : "");
    const s = p.secondHand;
    setCondition(s?.condition ?? "");
    setConditionNote(s?.conditionNote ?? "");
    setPriceWhenNew(s?.priceWhenNewPaise ? rupees(s.priceWhenNewPaise) : "");
    setBillBox(s?.hasBillAndBox ?? false);
    setUsedAge(s?.usedAge ?? "");
    setWarrantyLeft(s?.warrantyLeft ?? "");
    setImei("");
    const [first, ...rest] = p.variants;
    if (first) {
      setPrice(rupees(first.pricePaise));
      setMrp(first.mrpPaise > first.pricePaise ? rupees(first.mrpPaise) : "");
      setVariantLabel(first.size);
      setColour(first.colour);
    }
    setStock("");
    setSku("");
    setMore(
      rest.map((v) => ({
        id: uid(),
        size: v.size,
        colour: v.colour,
        sku: "",
        price: rupees(v.pricePaise),
        mrp: rupees(v.mrpPaise),
        stock: "",
      })),
    );
    setErrors({});
  }

  function validate(submit: boolean): Errors {
    const next: Errors = {};
    if (photos.length === 0) next.photos = ts("seller.products.errPhoto");
    if (title.trim().length < 3) next.title = ts("seller.products.errTitle");
    if (!categoryId) next.categoryId = ts("seller.products.errCategory");
    if (!editing) {
      const pp = toPaise(price);
      const mp = mrp.trim() && !used ? toPaise(mrp) : pp;
      if (!(pp >= 100)) next.price = ts("seller.products.errPrice");
      else if (pp > mp) next.mrp = ts("seller.products.errMrp");
      const n = Number(stock);
      if (stock.trim() === "" || !Number.isInteger(n) || n < 0)
        next.stock = ts("seller.products.errStock");
      more.forEach((v, i) => {
        const vp = toPaise(v.price);
        const vm = v.mrp.trim() ? toPaise(v.mrp) : vp;
        const vs = Number(v.stock);
        if (!v.size.trim() && !v.colour.trim())
          next[`more-${v.id}`] = ts("seller.products.errOptionLabel", { n: i + 2 });
        else if (!(vp >= 100)) next[`more-${v.id}`] = ts("seller.products.errOptionPrice", { n: i + 2 });
        else if (vp > vm) next[`more-${v.id}`] = ts("seller.products.errOptionMrp", { n: i + 2 });
        else if (v.stock.trim() === "" || !Number.isInteger(vs) || vs < 0)
          next[`more-${v.id}`] = ts("seller.products.errOptionStock", { n: i + 2 });
      });
      const skus = [sku, ...more.map((v) => v.sku)].map((s) => s.trim()).filter(Boolean);
      if (new Set(skus.map((s) => s.toLowerCase())).size !== skus.length)
        next.sku = ts("seller.products.errSkuUnique");
    }
    const labels = specs.filter((s) => s.label.trim() || s.value.trim());
    if (labels.some((s) => !s.label.trim() || !s.value.trim()))
      next.specs = ts("seller.products.errSpecIncomplete");
    else if (new Set(labels.map((s) => keyOfLabel(s.label).toLowerCase())).size !== labels.length)
      next.specs = ts("seller.products.errSpecDuplicate");
    if (country.trim().length < 2) next.country = ts("seller.products.errCountry");
    if (!used && madeToOrder) {
      const leadError = madeToOrderDaysError(leadDays);
      if (leadError) next.leadDays = leadError;
    }
    if (submit && legalRequired) {
      if (!legal.manufacturer.trim() && !legal.packer.trim() && !legal.importer.trim())
        next.manufacturer = ts("seller.products.errManufacturer");
      if (!legal.netQuantity.trim()) next.netQuantity = ts("seller.products.errNetQuantity");
      if (!legal.consumerCare.trim())
        next.consumerCare = ts("seller.products.errConsumerCare");
    }
    if (used) {
      if (photos.length > 0 && photos.length < 3)
        next.photos = ts("seller.products.errUsedPhotos");
      if (!condition) next.condition = ts("seller.products.errCondition");
      if (conditionNote.trim().length < 10)
        next.conditionNote = ts("seller.products.errConditionNote");
      if (!ownership) next.ownership = ts("seller.products.errOwnership");
      if (phone && (submit || imei.trim())) {
        if (!/^\d{15}$/.test(imei.trim()))
          next.imei = ts("seller.products.errImeiLength");
        else if (!isValidImei(imei.trim()))
          next.imei = ts("seller.products.errImeiInvalid");
      }
    }
    return next;
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const submit = live || intent.current === "submit";
    const next = validate(submit);
    setErrors(next);
    if (Object.values(next).some(Boolean)) {
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
      );
      return;
    }
    setBusy(submit ? "submit" : "draft");
    const secondHand =
      used && condition
        ? {
            condition,
            conditionNote: conditionNote.trim(),
            priceWhenNewPaise: priceWhenNew.trim() ? toPaise(priceWhenNew) : null,
            hasBillAndBox: billBox,
            ownershipDeclared: true as const,
            usedAge: usedAge.trim(),
            warrantyLeft: warrantyLeft.trim(),
            imei: phone ? imei.trim() : "",
          }
        : undefined;
    const common = {
      title: title.trim(),
      categoryId,
      description: description.trim(),
      brand: brand.trim().replace(/\s+/g, " ").slice(0, 60),
      imageKeys: photos,
      secondHand,
      specs: specs
        .filter((s) => s.label.trim() && s.value.trim())
        .map((s) => ({ key: keyOfLabel(s.label), value: s.value.trim() })),
      legal: Object.fromEntries(Object.entries(legal).map(([k, v]) => [k, v.trim()])) as LegalInput,
      countryOfOrigin: country.trim(),
      madeToOrderDays: !used && madeToOrder ? Number(leadDays.trim()) : null,
      submit,
    };
    try {
      if (product) {
        await clientApi.seller.updateProduct({ id: product.id, ...common });
        router.replace(submit ? "/products?updated=1" : "/products?draft=1");
        router.refresh();
        return;
      }
      const pricePaise = toPaise(price);
      await clientApi.seller.createProduct({
        ...common,
        variantLabel: variantLabel.trim(),
        colour: colour.trim(),
        sku: sku.trim(),
        pricePaise,
        mrpPaise: mrp.trim() && !used ? toPaise(mrp) : pricePaise,
        onHand: Number(stock),
        moreVariants: more.map((v) => {
          const p = toPaise(v.price);
          return {
            size: v.size.trim(),
            colour: v.colour.trim(),
            sku: v.sku.trim(),
            pricePaise: p,
            mrpPaise: v.mrp.trim() ? toPaise(v.mrp) : p,
            onHand: Number(v.stock),
          };
        }),
      });
      router.replace(submit ? "/products?added=1" : "/products?draft=1");
      router.refresh();
    } catch (err) {
      setErrors({ form: errorMessage(err) });
      setBusy(null);
    }
  }

  const draftable = !product || product.status === "draft" || product.status === "rejected";
  const invalid = (k: string) => (errors[k] ? true : undefined);
  const described = (k: string, hint = true) =>
    errors[k] ? `${k}-error` : hint ? `${k}-hint` : undefined;

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {editing ? null : <CopyFromSimilar onCopy={copyFrom} />}

      <fieldset>
        <legend className="text-body-sm font-medium text-ink">{ts("seller.products.photos")}</legend>
        <p id="photos-hint" className="mt-1 text-body-sm text-ink-3">
          {used
            ? ts("seller.products.photosHintUsed", { max: MAX_PHOTOS })
            : ts("seller.products.photosHint", { max: MAX_PHOTOS })}
        </p>
        <p className="mt-1 text-body-sm text-ink-3">
          {ts("seller.products.photosTip")}
        </p>
        <ul className="mt-3 grid grid-cols-3 gap-3 sm:grid-cols-4">
          {photos.map((key, i) => (
            <li
              key={key}
              className="relative aspect-square overflow-hidden rounded-sm border border-line bg-white"
            >
              <Image
                src={key}
                alt={ts("seller.products.photoN", { n: i + 1 })}
                fill
                sizes="160px"
                // The first photo is at the top of the form, so often the largest thing painted.
                loading={i === 0 ? "eager" : "lazy"}
                className="object-cover"
              />
              <button
                type="button"
                onClick={() => setPhotos((p) => p.filter((k) => k !== key))}
                aria-label={ts("seller.products.removePhotoN", { n: i + 1 })}
                className="absolute top-1 right-1 inline-flex size-8 items-center justify-center rounded-full bg-surface text-ink shadow-e1 hover:bg-sunken"
              >
                <X size={16} weight="bold" aria-hidden />
              </button>
            </li>
          ))}
          {Array.from({ length: uploading }, (_, i) => (
            <li
              key={`up-${i}`}
              className="flex aspect-square items-center justify-center rounded-sm border border-line bg-sunken text-ink-3"
            >
              <Spinner /> <span className="sr-only">{ts("seller.products.uploadingPhoto")}</span>
            </li>
          ))}
          {photos.length + uploading < MAX_PHOTOS ? (
            <>
              <li>
                <PhotoInput
                  capture
                  invalid={Boolean(errors.photos) && photos.length === 0}
                  onFiles={addPhotos}
                />
              </li>
              <li>
                <PhotoInput onFiles={addPhotos} />
              </li>
            </>
          ) : null}
        </ul>
        {errors.photos ? (
          <p role="alert" className="mt-2 text-body-sm text-danger">
            {errors.photos}
          </p>
        ) : null}
      </fieldset>

      <Field
        id="title"
        label={ts("seller.products.nameLabel")}
        error={errors.title}
        hint={ts("seller.products.nameHint")}
      >
        <input
          id="title"
          name="title"
          maxLength={120}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
          aria-invalid={invalid("title")}
          aria-describedby={described("title")}
          className={inputClass}
        />
      </Field>

      <Field
        id="brand"
        label={ts("seller.products.brandLabel")}
        hint={ts("seller.products.brandHint")}
      >
        <input
          id="brand"
          name="brand"
          maxLength={60}
          list="brand-options"
          autoComplete="off"
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          aria-describedby="brand-hint"
          className={inputClass}
        />
        <datalist id="brand-options">
          {brandNames.map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </Field>

      <Field id="categoryId" label={ts("seller.products.category")} error={errors.categoryId}>
        <select
          id="categoryId"
          name="categoryId"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          required
          aria-invalid={invalid("categoryId")}
          aria-describedby={described("categoryId", false)}
          className={inputClass}
        >
          <option value="" disabled>
            {ts("seller.products.chooseCategory")}
          </option>
          {recent.length ? (
            <optgroup label={ts("seller.products.recentlyUsed")}>
              {recent.map((c) => (
                <option key={`r-${c.id}`} value={c.id}>
                  {c.name}
                  {c.parent ? ` (${c.parent})` : ""}
                </option>
              ))}
            </optgroup>
          ) : null}
          {[...groups].map(([parent, list]) => (
            <optgroup key={parent} label={parent}>
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>

      {used ? (
        <fieldset className="flex flex-col gap-5 rounded-sm border border-line p-4">
          <legend className="px-1 text-body-sm font-semibold text-ink">
            {ts("seller.products.usedTitle")}
          </legend>
          <p className="-mt-2 text-body-sm text-ink-2">
            {ts("seller.products.usedNote")}
          </p>
          <Field id="condition" label={ts("seller.products.condition")} error={errors.condition}>
            <select
              id="condition"
              value={condition}
              onChange={(e) => setCondition(e.target.value as ProductCondition)}
              aria-invalid={invalid("condition")}
              aria-describedby={described("condition", false)}
              className={inputClass}
            >
              <option value="" disabled>
                {ts("seller.products.chooseCondition")}
              </option>
              {PRODUCT_CONDITIONS.map((c) => (
                <option key={c} value={c}>
                  {CONDITION_LABEL[c]}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="conditionNote"
            label={ts("seller.products.conditionNoteLabel")}
            error={errors.conditionNote}
            hint={ts("seller.products.conditionNoteHint")}
          >
            <textarea
              id="conditionNote"
              rows={3}
              maxLength={1000}
              value={conditionNote}
              onChange={(e) => setConditionNote(e.target.value)}
              aria-invalid={invalid("conditionNote")}
              aria-describedby={described("conditionNote")}
              className={`${inputClass} h-auto py-2.5`}
            />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              id="usedAge"
              label={ts("seller.products.usedAgeLabel")}
              hint={ts("seller.products.usedAgeHint")}
            >
              <input
                id="usedAge"
                maxLength={60}
                value={usedAge}
                onChange={(e) => setUsedAge(e.target.value)}
                aria-describedby="usedAge-hint"
                className={inputClass}
              />
            </Field>
            <Field
              id="warrantyLeft"
              label={ts("seller.products.warrantyLabel")}
              hint={ts("seller.products.warrantyHint")}
            >
              <input
                id="warrantyLeft"
                maxLength={80}
                value={warrantyLeft}
                onChange={(e) => setWarrantyLeft(e.target.value)}
                aria-describedby="warrantyLeft-hint"
                className={inputClass}
              />
            </Field>
          </div>
          {phone ? (
            <Field
              id="imei"
              label={ts("seller.products.imeiLabel")}
              error={errors.imei}
              hint={ts("seller.products.imeiHint")}
            >
              <input
                id="imei"
                inputMode="numeric"
                autoComplete="off"
                maxLength={15}
                value={imei}
                onChange={(e) => setImei(e.target.value.replace(/\D/g, ""))}
                aria-invalid={invalid("imei")}
                aria-describedby={described("imei")}
                className={`${inputClass} tabular-nums`}
              />
            </Field>
          ) : null}
          <Field
            id="priceWhenNew"
            label={ts("seller.products.priceWhenNewLabel")}
            hint={ts("seller.products.priceWhenNewHint")}
          >
            <input
              id="priceWhenNew"
              inputMode="decimal"
              value={priceWhenNew}
              onChange={(e) => setPriceWhenNew(e.target.value)}
              aria-describedby="priceWhenNew-hint"
              className={`${inputClass} tabular-nums`}
            />
          </Field>
          <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
            <input
              type="checkbox"
              checked={billBox}
              onChange={(e) => setBillBox(e.target.checked)}
              className="size-5 accent-navy"
            />
            {ts("seller.products.billBox")}
          </label>
          <div>
            <label className="flex items-start gap-3 text-body-sm text-ink">
              <input
                type="checkbox"
                checked={ownership}
                onChange={(e) => setOwnership(e.target.checked)}
                aria-invalid={invalid("ownership")}
                aria-describedby={errors.ownership ? "ownership-error" : undefined}
                className="mt-0.5 size-5 shrink-0 accent-navy"
              />
              {ts("seller.products.ownership")}
            </label>
            {errors.ownership ? (
              <p id="ownership-error" className="mt-1.5 text-body-sm text-danger">
                {errors.ownership}
              </p>
            ) : null}
          </div>
        </fieldset>
      ) : null}

      <Field
        id="description"
        label={ts("seller.products.descriptionLabel")}
        hint={ts("seller.products.descriptionHint")}
      >
        <textarea
          id="description"
          rows={4}
          maxLength={4000}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-describedby="description-hint"
          className={`${inputClass} h-auto py-2.5`}
        />
      </Field>

      <SpecsEditor rows={specs} onChange={setSpecs} error={errors.specs} />

      {used ? null : (
        <fieldset className="flex flex-col gap-4 rounded-sm border border-line p-4">
          <legend className="px-1 text-body-sm font-semibold text-ink">
            {ts("seller.products.madeToOrder")}
          </legend>
          <label className="flex items-start gap-3 text-body-sm text-ink">
            <input
              type="checkbox"
              checked={madeToOrder}
              onChange={(e) => setMadeToOrder(e.target.checked)}
              aria-describedby="madeToOrder-hint"
              className="mt-0.5 size-5 shrink-0 accent-navy"
            />
            <span>
              {ts("seller.products.madeToOrderCheck")}
              <span id="madeToOrder-hint" className="mt-0.5 block text-ink-3">
                {editing
                  ? ts("seller.products.madeToOrderHintEditing")
                  : ts("seller.products.madeToOrderHint")}
              </span>
            </span>
          </label>
          {madeToOrder ? (
            <Field
              id="leadDays"
              label={ts("seller.products.leadDaysLabel")}
              error={errors.leadDays}
              hint={ts("seller.products.leadDaysHint")}
            >
              <input
                id="leadDays"
                inputMode="numeric"
                maxLength={2}
                value={leadDays}
                onChange={(e) => setLeadDays(e.target.value.replace(/\D/g, ""))}
                aria-invalid={invalid("leadDays")}
                aria-describedby={described("leadDays")}
                className={`${inputClass} max-w-32 tabular-nums`}
              />
            </Field>
          ) : null}
        </fieldset>
      )}

      <fieldset className="flex flex-col gap-5 rounded-sm border border-line p-4">
        <legend className="px-1 text-body-sm font-semibold text-ink">
          {legalRequired
            ? ts("seller.products.packaging")
            : ts("seller.products.packagingOptional")}
        </legend>
        <p className="-mt-2 text-body-sm text-ink-2">
          {legalRequired
            ? ts("seller.products.packagingRequiredNote")
            : ts("seller.products.packagingOptionalNote")}
        </p>
        <div className="grid gap-5 sm:grid-cols-2">
          {LEGAL_FIELDS.map((f) => {
            const req =
              legalRequired &&
              (f.key === "netQuantity" || f.key === "consumerCare" || f.key === "manufacturer");
            return (
              <Field
                key={f.key}
                id={f.key}
                label={
                  <>
                    {f.key === "manufacturer" && legalRequired
                      ? ts("seller.products.manufacturerOr")
                      : f.label}
                    {req ? <span className="text-danger"> *</span> : null}
                  </>
                }
                error={errors[f.key]}
                hint={f.hint}
              >
                <input
                  id={f.key}
                  maxLength={f.key === "netQuantity" ? 40 : f.key === "bestBefore" ? 60 : 200}
                  value={legal[f.key]}
                  onChange={(e) => setLegal((l) => ({ ...l, [f.key]: e.target.value }))}
                  aria-invalid={invalid(f.key)}
                  aria-describedby={described(f.key)}
                  className={inputClass}
                />
              </Field>
            );
          })}
          <Field
            id="country"
            label={ts("seller.products.countryLabel")}
            error={errors.country}
            hint={ts("seller.products.countryHint")}
          >
            <input
              id="country"
              maxLength={60}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              aria-invalid={invalid("country")}
              aria-describedby={described("country")}
              className={inputClass}
            />
          </Field>
        </div>
      </fieldset>

      {editing ? null : (
        <fieldset className="flex flex-col gap-5 rounded-sm border border-line p-4">
          <legend className="px-1 text-body-sm font-semibold text-ink">
            {ts("seller.products.priceAndStock")}
          </legend>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              id="price"
              label={ts("seller.products.sellingPriceRupee")}
              error={errors.price}
              hint={ts("seller.products.priceHint")}
            >
              <input
                id="price"
                inputMode="decimal"
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                aria-invalid={invalid("price")}
                aria-describedby={described("price")}
                className={`${inputClass} tabular-nums`}
              />
            </Field>
            {used ? null : (
              <Field
                id="mrp"
                label={ts("seller.products.mrpRupee")}
                error={errors.mrp}
                hint={ts("seller.products.mrpHint")}
              >
                <input
                  id="mrp"
                  inputMode="decimal"
                  value={mrp}
                  onChange={(e) => setMrp(e.target.value)}
                  aria-invalid={invalid("mrp")}
                  aria-describedby={described("mrp")}
                  className={`${inputClass} tabular-nums`}
                />
              </Field>
            )}
            <Field id="stock" label={ts("seller.products.stockLabel")} error={errors.stock}>
              <input
                id="stock"
                type="number"
                inputMode="numeric"
                min={0}
                max={100000}
                step={1}
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                required
                aria-invalid={invalid("stock")}
                aria-describedby={described("stock", false)}
                className={`${inputClass} tabular-nums`}
              />
            </Field>
            <Field
              id="variantLabel"
              label={ts("seller.products.sizeOrPack")}
              hint={ts("seller.products.sizeOrPackHint")}
            >
              <input
                id="variantLabel"
                maxLength={40}
                value={variantLabel}
                onChange={(e) => setVariantLabel(e.target.value)}
                aria-describedby="variantLabel-hint"
                className={inputClass}
              />
            </Field>
            <Field id="colour" label={ts("seller.products.colour")} hint={ts("seller.products.colourHint")}>
              <input
                id="colour"
                maxLength={40}
                value={colour}
                onChange={(e) => setColour(e.target.value)}
                aria-describedby="colour-hint"
                className={inputClass}
              />
            </Field>
            <Field
              id="sku"
              label={ts("seller.products.skuLabel")}
              error={errors.sku}
              hint={ts("seller.products.skuHint")}
            >
              <input
                id="sku"
                maxLength={40}
                autoComplete="off"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                aria-invalid={invalid("sku")}
                aria-describedby={described("sku")}
                className={inputClass}
              />
            </Field>
          </div>
          {used ? null : <MoreVariants rows={more} onChange={setMore} errors={errors} />}
        </fieldset>
      )}

      {errors.form ? (
        <p
          role="alert"
          className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
        >
          {errors.form}
        </p>
      ) : null}
      <p className="text-body-sm text-ink-2">
        {live
          ? ts("seller.products.liveNote")
          : ts("seller.products.draftPrivateNote")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="lg"
          loading={busy === "submit"}
          disabled={uploading > 0 || busy !== null}
          onClick={() => (intent.current = "submit")}
        >
          {live ? ts("seller.products.sendChanges") : ts("seller.products.sendForApproval")}
        </Button>
        {draftable ? (
          <Button
            type="submit"
            variant="secondary"
            size="lg"
            loading={busy === "draft"}
            disabled={uploading > 0 || busy !== null}
            onClick={() => (intent.current = "draft")}
          >
            {ts("seller.products.saveDraft")}
          </Button>
        ) : null}
        <Button variant="ghost" size="lg" onClick={() => router.back()} disabled={busy !== null}>
          {ts("seller.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

function PhotoInput({
  capture,
  invalid,
  onFiles,
}: {
  capture?: boolean;
  invalid?: boolean;
  onFiles: (f: FileList | null) => void;
}) {
  return (
    <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1.5 rounded-sm border border-dashed border-control bg-surface text-center text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-info">
      {capture ? <Camera size={24} aria-hidden /> : <Images size={24} aria-hidden />}
      {capture ? ts("seller.products.takePhoto") : ts("seller.products.choosePhotos")}
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={!capture}
        capture={capture ? "environment" : undefined}
        className="sr-only"
        aria-describedby="photos-hint"
        aria-invalid={invalid ? true : undefined}
        onChange={(e) => {
          onFiles(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
    </label>
  );
}

function SpecsEditor({
  rows,
  onChange,
  error,
}: {
  rows: SpecRow[];
  onChange: (r: SpecRow[]) => void;
  error?: string;
}) {
  const set = (id: number, patch: Partial<SpecRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <fieldset>
      <legend className="text-body-sm font-medium text-ink">
        {ts("seller.products.specsTitle")}
      </legend>
      <p id="specs-hint" className="mt-1 text-body-sm text-ink-3">
        {ts("seller.products.specsHint")}
      </p>
      <datalist id="spec-names">
        {SPEC_SUGGESTIONS.map((s) => (
          <option key={s.key} value={s.label} />
        ))}
      </datalist>
      {rows.length ? (
        <ul className="mt-3 flex flex-col gap-2">
          {rows.map((r, i) => (
            <li key={r.id} className="flex items-start gap-2">
              <input
                aria-label={ts("seller.products.specName", { n: i + 1 })}
                list="spec-names"
                maxLength={40}
                placeholder={ts("seller.products.specNamePlaceholder")}
                value={r.label}
                onChange={(e) => set(r.id, { label: e.target.value })}
                className={cn(inputClass, "w-2/5")}
              />
              <input
                aria-label={ts("seller.products.specValue", { n: i + 1 })}
                maxLength={200}
                placeholder={ts("seller.products.specValuePlaceholder")}
                value={r.value}
                onChange={(e) => set(r.id, { value: e.target.value })}
                className={cn(inputClass, "min-w-0 flex-1")}
              />
              <button
                type="button"
                onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
                aria-label={ts("seller.products.removeSpec", { n: i + 1 })}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink"
              >
                <Trash size={18} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      {rows.length < MAX_SPECS ? (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => onChange([...rows, { id: uid(), label: "", value: "" }])}
        >
          <Plus size={16} aria-hidden /> {ts("seller.products.addSpec")}
        </Button>
      ) : null}
    </fieldset>
  );
}

function MoreVariants({
  rows,
  onChange,
  errors,
}: {
  rows: VariantRow[];
  onChange: (r: VariantRow[]) => void;
  errors: Errors;
}) {
  const set = (id: number, patch: Partial<VariantRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const cell = (r: VariantRow, i: number, k: keyof Omit<VariantRow, "id">, label: string) => (
    <label className="flex flex-col gap-1 text-caption text-ink-2">
      {label}
      <input
        value={r[k]}
        inputMode={k === "price" || k === "mrp" ? "decimal" : k === "stock" ? "numeric" : undefined}
        maxLength={40}
        onChange={(e) => set(r.id, { [k]: e.target.value })}
        aria-label={ts("seller.products.fieldOptionN", { field: label, n: i + 2 })}
        aria-invalid={errors[`more-${r.id}`] ? true : undefined}
        className={cn(
          inputClass,
          (k === "price" || k === "mrp" || k === "stock") && "tabular-nums",
        )}
      />
    </label>
  );
  return (
    <div>
      {rows.length ? (
        <ul className="flex flex-col gap-3">
          {rows.map((r, i) => (
            <li key={r.id} className="rounded-sm border border-line p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-body-sm font-medium text-ink">
                  {ts("seller.products.optionN", { n: i + 2 })}
                </p>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
                >
                  {ts("seller.common.remove")}
                  <span className="sr-only"> {ts("seller.products.optionLowerN", { n: i + 2 })}</span>
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {cell(r, i, "size", ts("seller.products.size"))}
                {cell(r, i, "colour", ts("seller.products.colour"))}
                {cell(r, i, "sku", ts("seller.products.yourSku"))}
                {cell(r, i, "price", ts("seller.products.priceRupee"))}
                {cell(r, i, "mrp", ts("seller.products.mrpRupee"))}
                {cell(r, i, "stock", ts("seller.stock.inStock"))}
              </div>
              {errors[`more-${r.id}`] ? (
                <p role="alert" className="mt-2 text-body-sm text-danger">
                  {errors[`more-${r.id}`]}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length < 29 ? (
        <Button
          variant="secondary"
          size="sm"
          className={rows.length ? "mt-3" : undefined}
          onClick={() =>
            onChange([
              ...rows,
              { id: uid(), size: "", colour: "", sku: "", price: "", mrp: "", stock: "" },
            ])
          }
        >
          <Plus size={16} aria-hidden /> {ts("seller.products.addAnotherVariant")}
        </Button>
      ) : null}
    </div>
  );
}

/** "Copy from similar": start from one of the shop's own products. Photos and SKUs stay behind. */
function CopyFromSimilar({ onCopy }: { onCopy: (p: ProductForEdit) => void }) {
  const [list, setList] = useState<{ id: string; title: string }[] | null>(null);
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    clientApi.seller
      .products({ q: "", filter: "all" })
      .then((r) => alive && setList(r.map((p) => ({ id: p.id, title: p.title }))))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, []);

  if (!list?.length) return null;

  async function copy() {
    if (!picked) return;
    setBusy(true);
    setNote(null);
    try {
      const p = await clientApi.seller.product({ id: picked });
      onCopy(p);
      setNote(ts("seller.products.copiedFrom", { title: p.title }));
    } catch (e) {
      setNote(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-sm bg-canvas p-4">
      <label htmlFor="copy-from" className="text-body-sm font-medium text-ink">
        {ts("seller.products.copyTitle")}
      </label>
      <p id="copy-from-hint" className="mt-1 text-body-sm text-ink-3">
        {ts("seller.products.copyHint")}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <select
          id="copy-from"
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
          aria-describedby="copy-from-hint"
          className={cn(inputClass, "min-w-0 flex-1 basis-56")}
        >
          <option value="">{ts("seller.products.chooseProduct")}</option>
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <Button variant="secondary" onClick={copy} loading={busy} disabled={!picked}>
          {ts("seller.products.copyDetails")}
        </Button>
      </div>
      {note ? (
        <p role="status" className="mt-2 text-body-sm text-ink-2">
          {note}
        </p>
      ) : null}
    </div>
  );
}
