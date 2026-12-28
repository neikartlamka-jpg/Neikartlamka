"use client";

/**
 * Add or edit a product for a seller (phase2plan.md 4.3): the same simple form a seller uses, in the same order
 * (photos first, then the few facts a customer needs), plus the shop to add it to and a required "why" note that
 * the seller sees and the history keeps. Saving puts it live at once (staff approve it themselves).
 * Money is typed in rupees and sent in paise.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Images,
  Plus,
  Storefront,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import type {
  AdminCategory,
  LegalInput,
  StaffProductForm,
  StaffProductInput,
} from "@toumun/contracts";
import {
  CONDITION_LABEL,
  isValidImei,
  LEGAL_FIELDS,
  PRODUCT_CONDITIONS,
  SPEC_SUGGESTIONS,
} from "@toumun/contracts/constants";
import { Button, cn, inputClass, Spinner } from "@toumun/ui-web";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { MediaFrame } from "./media-frame";
import { SaveBar } from "./save-bar";
import { toast } from "./toast";

export interface StoreOption {
  id: string;
  name: string;
  sellerId: string;
  sellerStatus: string;
  locality: string;
  isPlatformOwned: boolean;
}

type Condition = (typeof PRODUCT_CONDITIONS)[number];
type Errors = Record<string, string | undefined>;
interface SpecRow {
  rid: number;
  label: string;
  value: string;
}
interface VariantRow {
  rid: number;
  id?: string;
  size: string;
  colour: string;
  sku: string;
  price: string;
  mrp: string;
  stock: string;
  reserved: number;
}

const MAX_PHOTOS = 6;
const MAX_SPECS = 30;
const MAX_VARIANTS = 30;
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
const MONEY = /^\d{1,7}(\.\d{1,2})?$/;

const labelOfKey = (key: string) =>
  SPEC_SUGGESTIONS.find((s) => s.key.toLowerCase() === key.toLowerCase())?.label ?? key;
const keyOfLabel = (label: string) =>
  SPEC_SUGGESTIONS.find((s) => s.label.toLowerCase() === label.trim().toLowerCase())?.key ??
  label.trim();
const isPhoneCategory = (name: string, parent = "") =>
  /\b(phones?|mobiles?|smartphones?)\b/i.test(`${name} ${parent}`);

const emptyVariant = (rid: number): VariantRow => ({
  rid,
  size: "",
  colour: "",
  sku: "",
  price: "",
  mrp: "",
  stock: "1",
  reserved: 0,
});

/** Uploads one photo with the staff member's session. Returns the media key. */
async function uploadPhoto(file: File): Promise<string> {
  const body = new FormData();
  body.set("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}/upload/image`, { method: "POST", credentials: "include", body });
  } catch {
    throw new Error(ta("admin.prod.form.offline"));
  }
  const json = (await res.json().catch(() => ({}))) as { key?: string; message?: string };
  if (!res.ok || !json.key) throw new Error(json.message ?? ta("admin.prod.form.uploadFailed"));
  return json.key;
}

interface EditorProps {
  categories: AdminCategory[];
  /** Editing: the product as it is now. */
  initial?: StaffProductForm;
  /** Adding: the shop picked already (`?store=`). */
  store?: StoreOption | null;
}

/** "Discard" on the edit page starts the form again from the saved product. */
export function ProductEditor(props: EditorProps) {
  const [version, setVersion] = useState(0);
  return <Editor key={version} {...props} onDiscard={() => setVersion((v) => v + 1)} />;
}

function Editor({
  categories,
  initial,
  store,
  onDiscard,
}: EditorProps & { onDiscard: () => void }) {
  const router = useRouter();
  // Row ids: fixed for the rows the page starts with (same on server and browser), counted up for new ones.
  const nextRid = useRef(10_000);
  const newRid = () => ++nextRid.current;
  const formId = useId();
  const editing = Boolean(initial);

  const [shop, setShop] = useState<StoreOption | null>(
    initial
      ? {
          id: initial.storeId,
          name: initial.storeName,
          sellerId: "",
          sellerStatus: "",
          locality: "",
          isPlatformOwned: false,
        }
      : (store ?? null),
  );
  const [photos, setPhotos] = useState<string[]>(initial?.imageKeys ?? []);
  const [uploading, setUploading] = useState(0);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [brand, setBrand] = useState(initial?.brand ?? "");
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const sh = initial?.secondHand;
  const [condition, setCondition] = useState<Condition | "">(sh?.condition ?? "");
  const [conditionNote, setConditionNote] = useState(sh?.conditionNote ?? "");
  const [priceWhenNew, setPriceWhenNew] = useState(
    sh?.priceWhenNewPaise ? rupees(sh.priceWhenNewPaise) : "",
  );
  const [billBox, setBillBox] = useState(sh?.hasBillAndBox ?? false);
  const [usedAge, setUsedAge] = useState(sh?.usedAge ?? "");
  const [warrantyLeft, setWarrantyLeft] = useState(sh?.warrantyLeft ?? "");
  const [imei, setImei] = useState(sh?.imei ?? "");
  const [ownership, setOwnership] = useState(false);
  const [legal, setLegal] = useState<LegalInput>({ ...EMPTY_LEGAL, ...initial?.legal });
  const [country, setCountry] = useState(initial?.countryOfOrigin ?? "India");
  // Packaging details stay folded away unless the category needs them or some are filled in.
  const [showLegal, setShowLegal] = useState(() =>
    Object.values(initial?.legal ?? {}).some((v) => String(v).trim()),
  );
  const [variants, setVariants] = useState<VariantRow[]>(() =>
    initial?.variants.length
      ? initial.variants.map((v, i) => ({
          rid: i + 1,
          id: v.id,
          size: v.size,
          colour: v.colour,
          sku: v.sku,
          price: rupees(v.pricePaise),
          mrp: v.mrpPaise > v.pricePaise ? rupees(v.mrpPaise) : "",
          stock: String(v.onHand),
          reserved: v.reserved,
        }))
      : [emptyVariant(1)],
  );
  const [specs, setSpecs] = useState<SpecRow[]>(() =>
    (initial?.specs ?? []).map((s, i) => ({
      rid: 500 + i,
      label: labelOfKey(s.key),
      value: s.value,
    })),
  );
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [brandNames, setBrandNames] = useState<string[]>([]);

  // Existing brands, so staff pick "Kitchen Pro" instead of typing a new spelling of it.
  useEffect(() => {
    clientApi.admin.catalog
      .brands({ page: 1, pageSize: 100, duplicatesOnly: false })
      .then((r) => setBrandNames(r.items.map((b) => b.name)))
      .catch(() => undefined);
  }, []);

  /* Categories: leaf ones, grouped by their parent ------------------------------------------------------- */

  const byId = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);
  const groups = useMemo(() => {
    const hasChild = new Set(categories.map((c) => c.parentId).filter(Boolean));
    const out = new Map<string, AdminCategory[]>();
    for (const c of categories) {
      if (hasChild.has(c.id)) continue;
      if (!c.isActive && c.id !== initial?.categoryId) continue;
      const path: string[] = [];
      let p = c.parentId ? byId.get(c.parentId) : undefined;
      while (p) {
        path.unshift(p.name);
        p = p.parentId ? byId.get(p.parentId) : undefined;
      }
      const g = path.join(" › ") || ta("admin.prod.form.categoryTop");
      out.set(g, [...(out.get(g) ?? []), c]);
    }
    return [...out.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([g, list]) =>
          [g, list.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))] as const,
      );
  }, [categories, byId, initial?.categoryId]);

  const category = categoryId ? byId.get(categoryId) : undefined;
  const parentName = category?.parentId ? (byId.get(category.parentId)?.name ?? "") : "";
  const used = Boolean(category && (category.isSecondHand || category.inheritedSecondHand));
  const legalRequired = category?.requiresLegalMetrology ?? false;
  const phone = used && Boolean(category && isPhoneCategory(category.name, parentName));

  /* Unsaved edits (edit page: SaveBar) -------------------------------------------------------------------- */

  const snapshot = JSON.stringify({
    shop: shop?.id,
    photos,
    title,
    brand,
    categoryId,
    description,
    condition,
    conditionNote,
    priceWhenNew,
    billBox,
    usedAge,
    warrantyLeft,
    imei,
    legal,
    country,
    variants: variants.map(({ rid: _r, ...v }) => v),
    specs: specs.map(({ rid: _r, ...s }) => s),
  });
  const [baseline] = useState(snapshot);
  const dirty = snapshot !== baseline || note.trim().length > 0;

  /* Photos ---------------------------------------------------------------------------------------------- */

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_PHOTOS - photos.length - uploading;
    const picked = [...files].slice(0, Math.max(0, room));
    setErrors((e) => ({
      ...e,
      photos:
        files.length > room ? ta("admin.prod.form.photosTooMany", { max: MAX_PHOTOS }) : undefined,
    }));
    setUploading((n) => n + picked.length);
    await Promise.all(
      picked.map(async (file) => {
        try {
          const key = await uploadPhoto(file);
          setPhotos((p) => (p.length < MAX_PHOTOS ? [...p, key] : p));
        } catch (err) {
          setErrors((e) => ({ ...e, photos: errorMessage(err) }));
        } finally {
          setUploading((n) => n - 1);
        }
      }),
    );
  }
  const movePhoto = (i: number, d: -1 | 1) =>
    setPhotos((p) => {
      const j = i + d;
      if (j < 0 || j >= p.length) return p;
      const n = [...p];
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });

  /* Checks (the same rules as the API, so mistakes show next to the field) --------------------------------- */

  function validate(): Errors {
    const e: Errors = {};
    if (!shop) e.shop = ta("admin.prod.form.err.shop");
    if (photos.length === 0) e.photos = ta("admin.prod.form.err.photo");
    else if (used && photos.length < 3) e.photos = ta("admin.prod.form.err.usedPhotos");
    if (title.trim().length < 3) e.title = ta("admin.prod.form.err.title");
    if (!categoryId) e.categoryId = ta("admin.prod.form.err.category");
    if (used) {
      if (!condition) e.condition = ta("admin.prod.form.err.condition");
      if (conditionNote.trim().length < 10)
        e.conditionNote = ta("admin.prod.form.err.conditionNote");
      if (priceWhenNew.trim() && !(MONEY.test(priceWhenNew.trim()) && toPaise(priceWhenNew) >= 100))
        e.priceWhenNew = ta("admin.prod.form.err.money");
      if (!ownership) e.ownership = ta("admin.prod.form.err.ownership");
      if (phone) {
        if (!/^\d{15}$/.test(imei.trim())) e.imei = ta("admin.prod.form.err.imeiLength");
        else if (!isValidImei(imei.trim())) e.imei = ta("admin.prod.form.err.imeiInvalid");
      }
    }
    if (legalRequired) {
      if (!legal.manufacturer.trim() && !legal.packer.trim() && !legal.importer.trim())
        e.manufacturer = ta("admin.prod.form.err.manufacturer");
      if (!legal.netQuantity.trim()) e.netQuantity = ta("admin.prod.form.err.netQuantity");
      if (!legal.consumerCare.trim()) e.consumerCare = ta("admin.prod.form.err.consumerCare");
    }
    if (country.trim().length < 2) e.country = ta("admin.prod.form.err.country");
    const skus = new Set<string>();
    variants.forEach((v, i) => {
      const n = i + 1;
      const price = v.price.trim();
      const mrp = v.mrp.trim();
      if (variants.length > 1 && !v.size.trim() && !v.colour.trim())
        e[`v-${v.rid}`] = ta("admin.prod.form.err.variantName", { n });
      else if (!MONEY.test(price) || toPaise(price) < 100)
        e[`v-${v.rid}`] = ta("admin.prod.form.err.variantPrice", { n });
      else if (mrp && (!MONEY.test(mrp) || toPaise(mrp) < toPaise(price)))
        e[`v-${v.rid}`] = ta("admin.prod.form.err.variantMrp", { n });
      else if (!/^\d{1,6}$/.test(v.stock.trim()) || Number(v.stock) > 100_000)
        e[`v-${v.rid}`] = ta("admin.prod.form.err.variantStock", { n });
      else if (v.sku.trim() && !/^[A-Za-z0-9._/-]{1,40}$/.test(v.sku.trim()))
        e[`v-${v.rid}`] = ta("admin.prod.form.err.variantSku", { n });
      const sku = v.sku.trim().toLowerCase();
      if (sku) {
        if (skus.has(sku)) e[`v-${v.rid}`] = ta("admin.prod.form.err.skuTwice", { n });
        skus.add(sku);
      }
    });
    const filled = specs.filter((s) => s.label.trim() || s.value.trim());
    if (filled.some((s) => !s.label.trim() || !s.value.trim()))
      e.specs = ta("admin.prod.form.err.specIncomplete");
    else if (new Set(filled.map((s) => keyOfLabel(s.label).toLowerCase())).size !== filled.length)
      e.specs = ta("admin.prod.form.err.specTwice");
    if (note.trim().length < 3) e.note = ta("admin.prod.form.err.note");
    return e;
  }

  async function save() {
    setServerError(null);
    const e = validate();
    setErrors(e);
    const first = Object.keys(e).find((k) => e[k]);
    if (first) {
      const el = document.getElementById(`${formId}-${first}`);
      el?.focus();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    if (!shop) return;
    const input: StaffProductInput = {
      storeId: shop.id,
      ...(initial ? { id: initial.id } : {}),
      title: title.trim(),
      categoryId,
      description: description.trim(),
      brand: brand.trim(),
      imageKeys: photos,
      secondHand: used
        ? {
            condition: condition as Condition,
            conditionNote: conditionNote.trim(),
            priceWhenNewPaise: priceWhenNew.trim() ? toPaise(priceWhenNew) : null,
            hasBillAndBox: billBox,
            ownershipDeclared: true,
            usedAge: usedAge.trim(),
            warrantyLeft: warrantyLeft.trim(),
            imei: phone ? imei.trim() : "",
          }
        : undefined,
      specs: specs
        .filter((s) => s.label.trim() && s.value.trim())
        .map((s) => ({ key: keyOfLabel(s.label), value: s.value.trim() })),
      legal,
      countryOfOrigin: country.trim(),
      variants: variants.map((v) => {
        const pricePaise = toPaise(v.price);
        return {
          ...(v.id ? { id: v.id } : {}),
          size: v.size.trim(),
          colour: v.colour.trim(),
          sku: v.sku.trim(),
          pricePaise,
          mrpPaise: v.mrp.trim() ? toPaise(v.mrp) : pricePaise,
          onHand: Number(v.stock),
        };
      }),
      note: note.trim(),
    };
    setBusy(true);
    try {
      const r = await clientApi.admin.catalog.saveProduct(input);
      toast(editing ? ta("admin.prod.form.savedEdit") : ta("admin.prod.form.savedNew"));
      router.push(`/products/${r.id}`);
      router.refresh();
    } catch (err) {
      setServerError(errorMessage(err));
      requestAnimationFrame(() => document.getElementById(`${formId}-server`)?.focus());
    } finally {
      setBusy(false);
    }
  }

  const f = (name: string) => `${formId}-${name}`;
  const err = (name: string) => errors[name];
  const described = (name: string, hint = true) =>
    [err(name) ? `${f(name)}-error` : hint ? `${f(name)}-hint` : ""].filter(Boolean).join(" ") ||
    undefined;

  return (
    <form
      id={`${formId}-form`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className={cn("flex min-w-0 flex-col gap-5", editing && "pb-24")}
    >
      {serverError ? (
        <p
          id={`${formId}-server`}
          tabIndex={-1}
          role="alert"
          className="flex items-start gap-2 rounded-md border border-danger/25 bg-danger-subtle px-4 py-3 text-body-sm text-danger outline-none"
        >
          <WarningCircle size={18} aria-hidden className="mt-px shrink-0" />
          {serverError}
        </p>
      ) : null}

      <Section title={ta("admin.prod.form.shopTitle")} desc={ta("admin.prod.form.shopDesc")}>
        <StorePicker
          id={f("shop")}
          value={shop}
          locked={editing}
          error={err("shop")}
          onChange={(s) => {
            setShop(s);
            setErrors((e) => ({ ...e, shop: undefined }));
          }}
        />
      </Section>

      <Section
        title={ta("admin.prod.form.photosTitle")}
        desc={
          used
            ? ta("admin.prod.form.photosDescUsed", { max: MAX_PHOTOS })
            : ta("admin.prod.form.photosDesc", { max: MAX_PHOTOS })
        }
      >
        <ul
          className="grid grid-cols-2 gap-3 sm:grid-cols-3"
          aria-label={ta("admin.prod.form.photosList")}
        >
          {photos.map((k, i) => (
            <li key={`${k}-${i}`} className="flex min-w-0 flex-col gap-1.5">
              <div className="relative">
                <MediaFrame
                  src={k}
                  alt={ta("admin.prod.form.photoN", { n: i + 1 })}
                  ratio="1/1"
                  zoomable
                  sizes="(max-width: 640px) 50vw, 240px"
                />
                {i === 0 ? (
                  <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-xs bg-ink/80 px-1.5 py-0.5 text-micro font-semibold text-white">
                    {ta("admin.prod.form.cover")}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-1">
                <IconButton
                  label={ta("admin.prod.form.movePhotoEarlier", { n: i + 1 })}
                  disabled={i === 0}
                  onClick={() => movePhoto(i, -1)}
                >
                  <ArrowLeft size={16} aria-hidden />
                </IconButton>
                <IconButton
                  label={ta("admin.prod.form.movePhotoLater", { n: i + 1 })}
                  disabled={i === photos.length - 1}
                  onClick={() => movePhoto(i, 1)}
                >
                  <ArrowRight size={16} aria-hidden />
                </IconButton>
                <IconButton
                  label={ta("admin.prod.form.removePhoto", { n: i + 1 })}
                  onClick={() => setPhotos((p) => p.filter((_, j) => j !== i))}
                  danger
                >
                  <Trash size={16} aria-hidden />
                </IconButton>
              </div>
            </li>
          ))}
          {Array.from({ length: uploading }, (_, i) => (
            <li key={`up-${i}`} className="min-w-0">
              <span className="flex aspect-square w-full items-center justify-center rounded-sm border border-dashed border-control bg-sunken">
                <Spinner className="text-navy" />
                <span className="sr-only">{ta("admin.prod.form.uploading")}</span>
              </span>
            </li>
          ))}
          {photos.length + uploading < MAX_PHOTOS ? (
            <li className="min-w-0">
              <label
                htmlFor={f("photos")}
                className={cn(
                  "flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-sm border-2 border-dashed p-2 text-center text-body-sm font-medium text-ink-2 transition-colors hover:border-navy hover:text-navy has-[:focus-visible]:border-navy has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-navy/30",
                  err("photos") ? "border-danger" : "border-control",
                )}
              >
                <Images size={28} aria-hidden />
                {ta("admin.prod.form.addPhotos")}
                <span className="font-normal text-caption text-ink-3">
                  {ta("admin.prod.form.photoCount", { count: photos.length, max: MAX_PHOTOS })}
                </span>
                <input
                  id={f("photos")}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif"
                  className="sr-only"
                  aria-describedby={described("photos")}
                  aria-invalid={Boolean(err("photos")) || undefined}
                  onChange={(e) => {
                    void addPhotos(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </li>
          ) : null}
        </ul>
        <Hint id={f("photos")} error={err("photos")}>
          {ta("admin.prod.form.photosHint")}
        </Hint>
      </Section>

      <Section title={ta("admin.prod.form.aboutTitle")} desc={ta("admin.prod.form.aboutDesc")}>
        <div className="flex flex-col gap-4">
          <FormField
            id={f("title")}
            label={ta("admin.prod.field.name")}
            error={err("title")}
            hint={ta("admin.prod.form.titleHint")}
          >
            <input
              id={f("title")}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              autoComplete="off"
              className={inputClass}
              aria-invalid={Boolean(err("title")) || undefined}
              aria-describedby={described("title")}
            />
          </FormField>
          <FormField
            id={f("brand")}
            label={
              <>
                {ta("admin.prod.field.brand")} <Optional />
              </>
            }
            hint={ta("admin.prod.form.brandHint")}
          >
            <input
              id={f("brand")}
              value={brand}
              onChange={(e) => setBrand(e.target.value)}
              maxLength={60}
              list={`${formId}-brands`}
              autoComplete="off"
              className={inputClass}
              aria-describedby={described("brand")}
            />
            <datalist id={`${formId}-brands`}>
              {brandNames.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </FormField>
          <FormField
            id={f("categoryId")}
            label={ta("admin.prod.field.category")}
            error={err("categoryId")}
            hint={
              used && legalRequired
                ? `${ta("admin.prod.form.categoryUsed")} ${ta("admin.prod.form.categoryLegal")}`
                : used
                  ? ta("admin.prod.form.categoryUsed")
                  : legalRequired
                    ? ta("admin.prod.form.categoryLegal")
                    : ta("admin.prod.form.categoryHint")
            }
          >
            <select
              id={f("categoryId")}
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className={cn(inputClass, "pr-8")}
              aria-invalid={Boolean(err("categoryId")) || undefined}
              aria-describedby={described("categoryId")}
            >
              <option value="">{ta("admin.prod.form.chooseCategory")}</option>
              {groups.map(([g, list]) => (
                <optgroup key={g} label={g}>
                  {list.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.isSecondHand || c.inheritedSecondHand
                        ? ` · ${ta("admin.prod.secondHand")}`
                        : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </FormField>
          <FormField
            id={f("description")}
            label={
              <>
                {ta("admin.prod.field.description")} <Optional />
              </>
            }
            hint={ta("admin.prod.form.descriptionHint")}
          >
            <textarea
              id={f("description")}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={6}
              maxLength={4000}
              className={cn(inputClass, "h-auto min-h-32 py-2.5")}
              aria-describedby={described("description")}
            />
          </FormField>
        </div>
      </Section>

      {used ? (
        <Section
          title={ta("admin.prod.form.usedTitle")}
          desc={ta("admin.prod.form.usedDesc")}
          tone="navy"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              id={f("condition")}
              label={ta("admin.prod.sh.condition")}
              error={err("condition")}
            >
              <select
                id={f("condition")}
                value={condition}
                onChange={(e) => setCondition(e.target.value as Condition | "")}
                className={cn(inputClass, "pr-8")}
                aria-invalid={Boolean(err("condition")) || undefined}
                aria-describedby={described("condition", false)}
              >
                <option value="">{ta("admin.prod.form.chooseCondition")}</option>
                {PRODUCT_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {CONDITION_LABEL[c]}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField
              id={f("priceWhenNew")}
              label={
                <>
                  {ta("admin.prod.form.priceWhenNewRupee")} <Optional />
                </>
              }
              error={err("priceWhenNew")}
              hint={ta("admin.prod.form.priceWhenNewHint")}
            >
              <MoneyInput
                id={f("priceWhenNew")}
                value={priceWhenNew}
                onChange={setPriceWhenNew}
                invalid={Boolean(err("priceWhenNew"))}
                describedBy={described("priceWhenNew")}
              />
            </FormField>
            <FormField
              id={f("conditionNote")}
              label={ta("admin.prod.sh.note")}
              error={err("conditionNote")}
              hint={ta("admin.prod.form.conditionNoteHint")}
              className="sm:col-span-2"
            >
              <textarea
                id={f("conditionNote")}
                value={conditionNote}
                onChange={(e) => setConditionNote(e.target.value)}
                rows={3}
                maxLength={1000}
                className={cn(inputClass, "h-auto py-2.5")}
                aria-invalid={Boolean(err("conditionNote")) || undefined}
                aria-describedby={described("conditionNote")}
              />
            </FormField>
            <FormField
              id={f("usedAge")}
              label={
                <>
                  {ta("admin.prod.sh.usedAge")} <Optional />
                </>
              }
              hint={ta("admin.prod.form.usedAgeHint")}
            >
              <input
                id={f("usedAge")}
                value={usedAge}
                onChange={(e) => setUsedAge(e.target.value)}
                maxLength={60}
                className={inputClass}
                aria-describedby={described("usedAge")}
              />
            </FormField>
            <FormField
              id={f("warrantyLeft")}
              label={
                <>
                  {ta("admin.prod.sh.warranty")} <Optional />
                </>
              }
              hint={ta("admin.prod.form.warrantyHint")}
            >
              <input
                id={f("warrantyLeft")}
                value={warrantyLeft}
                onChange={(e) => setWarrantyLeft(e.target.value)}
                maxLength={80}
                className={inputClass}
                aria-describedby={described("warrantyLeft")}
              />
            </FormField>
            {phone ? (
              <FormField
                id={f("imei")}
                label={ta("admin.prod.form.imeiLabel")}
                error={err("imei")}
                hint={ta("admin.prod.form.imeiHint")}
              >
                <input
                  id={f("imei")}
                  value={imei}
                  onChange={(e) => setImei(e.target.value.replace(/\D/g, "").slice(0, 15))}
                  inputMode="numeric"
                  autoComplete="off"
                  className={cn(inputClass, "font-mono")}
                  aria-invalid={Boolean(err("imei")) || undefined}
                  aria-describedby={described("imei")}
                />
              </FormField>
            ) : null}
            <div className="flex flex-col gap-2 sm:col-span-2">
              <CheckRow checked={billBox} onChange={setBillBox} id={f("billBox")}>
                {ta("admin.prod.form.billBox")}
              </CheckRow>
              <CheckRow
                checked={ownership}
                onChange={(v) => {
                  setOwnership(v);
                  setErrors((e) => ({ ...e, ownership: undefined }));
                }}
                id={f("ownership")}
                invalid={Boolean(err("ownership"))}
              >
                {ta("admin.prod.form.ownership")}
              </CheckRow>
              {err("ownership") ? (
                <p id={`${f("ownership")}-error`} className="text-body-sm text-danger">
                  {err("ownership")}
                </p>
              ) : null}
            </div>
          </div>
        </Section>
      ) : null}

      <Section
        title={
          legalRequired
            ? ta("admin.prod.form.legalTitle")
            : ta("admin.prod.form.legalTitleOptional")
        }
        desc={
          legalRequired ? ta("admin.prod.form.legalDescRequired") : ta("admin.prod.form.legalDesc")
        }
      >
        {legalRequired || showLegal ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {LEGAL_FIELDS.map((lf) => {
              const required =
                legalRequired &&
                (lf.key === "netQuantity" ||
                  lf.key === "consumerCare" ||
                  lf.key === "manufacturer");
              return (
                <FormField
                  key={lf.key}
                  id={f(lf.key)}
                  label={
                    <>
                      {lf.key === "manufacturer" && legalRequired
                        ? ta("admin.prod.form.manufacturerOr")
                        : lf.label}
                      {!required ? (
                        <>
                          {" "}
                          <Optional />
                        </>
                      ) : null}
                    </>
                  }
                  error={err(lf.key)}
                  hint={lf.hint}
                  className={
                    lf.key === "manufacturer" || lf.key === "consumerCare"
                      ? "sm:col-span-2"
                      : undefined
                  }
                >
                  <input
                    id={f(lf.key)}
                    value={legal[lf.key]}
                    onChange={(e) => setLegal((l) => ({ ...l, [lf.key]: e.target.value }))}
                    maxLength={
                      lf.key === "netQuantity" || lf.key === "mfgMonthYear"
                        ? 40
                        : lf.key === "bestBefore"
                          ? 60
                          : 200
                    }
                    className={inputClass}
                    aria-invalid={Boolean(err(lf.key)) || undefined}
                    aria-describedby={described(lf.key)}
                  />
                </FormField>
              );
            })}
            <FormField
              id={f("country")}
              label={ta("admin.prod.view.origin")}
              error={err("country")}
              hint={ta("admin.prod.form.countryHint")}
            >
              <input
                id={f("country")}
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                maxLength={60}
                className={inputClass}
                aria-invalid={Boolean(err("country")) || undefined}
                aria-describedby={described("country")}
              />
            </FormField>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={f("country")}
                label={ta("admin.prod.view.origin")}
                error={err("country")}
                hint={ta("admin.prod.form.countryHint")}
              >
                <input
                  id={f("country")}
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  maxLength={60}
                  className={inputClass}
                  aria-invalid={Boolean(err("country")) || undefined}
                  aria-describedby={described("country")}
                />
              </FormField>
            </div>
            <div>
              <Button variant="secondary" onClick={() => setShowLegal(true)}>
                <Plus size={16} aria-hidden />
                {ta("admin.prod.form.addLegal")}
              </Button>
            </div>
          </div>
        )}
      </Section>

      <Section
        title={ta("admin.prod.form.variantsTitle")}
        desc={ta("admin.prod.form.variantsDesc")}
      >
        <ul className="flex flex-col gap-3">
          {variants.map((v, i) => {
            const set = (k: keyof VariantRow, val: string) =>
              setVariants((all) => all.map((x) => (x.rid === v.rid ? { ...x, [k]: val } : x)));
            const vid = (k: string) => `${formId}-v${v.rid}-${k}`;
            const e = err(`v-${v.rid}`);
            return (
              <li key={v.rid}>
                <fieldset
                  className={cn(
                    "min-w-0 rounded-md border p-3 sm:p-4",
                    e ? "border-danger/50" : "border-line",
                  )}
                  aria-describedby={e ? `${formId}-v-${v.rid}-error` : undefined}
                >
                  <legend className="sr-only">{ta("admin.prod.form.optionN", { n: i + 1 })}</legend>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p aria-hidden="true" className="text-body-sm font-semibold text-ink">
                      {ta("admin.prod.form.optionN", { n: i + 1 })}
                    </p>
                    {variants.length > 1 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-11 text-danger hover:text-danger"
                        onClick={() => setVariants((all) => all.filter((x) => x.rid !== v.rid))}
                      >
                        <Trash size={16} aria-hidden />
                        {ta("admin.prod.form.remove")}
                        <span className="sr-only">
                          {" "}
                          {ta("admin.prod.form.optionN", { n: i + 1 })}
                        </span>
                      </Button>
                    ) : null}
                  </div>
                  <div
                    id={`${formId}-v-${v.rid}`}
                    tabIndex={-1}
                    className="grid grid-cols-2 gap-3 outline-none sm:grid-cols-3"
                  >
                    <MiniField id={vid("size")} label={ta("admin.prod.form.size")}>
                      <input
                        id={vid("size")}
                        value={v.size}
                        onChange={(x) => set("size", x.target.value)}
                        maxLength={40}
                        className={inputClass}
                      />
                    </MiniField>
                    <MiniField id={vid("colour")} label={ta("admin.prod.form.colour")}>
                      <input
                        id={vid("colour")}
                        value={v.colour}
                        onChange={(x) => set("colour", x.target.value)}
                        maxLength={40}
                        className={inputClass}
                      />
                    </MiniField>
                    <MiniField
                      id={vid("sku")}
                      label={ta("admin.prod.form.sku")}
                      className="col-span-2 sm:col-span-1"
                    >
                      <input
                        id={vid("sku")}
                        value={v.sku}
                        onChange={(x) => set("sku", x.target.value)}
                        maxLength={40}
                        autoComplete="off"
                        spellCheck={false}
                        className={cn(inputClass, "font-mono")}
                      />
                    </MiniField>
                    <MiniField id={vid("price")} label={ta("admin.prod.form.priceRupee")}>
                      <MoneyInput
                        id={vid("price")}
                        value={v.price}
                        onChange={(x) => set("price", x)}
                        invalid={Boolean(e)}
                      />
                    </MiniField>
                    <MiniField
                      id={vid("mrp")}
                      label={
                        <>
                          {ta("admin.prod.form.mrpRupee")} <Optional />
                        </>
                      }
                    >
                      <MoneyInput id={vid("mrp")} value={v.mrp} onChange={(x) => set("mrp", x)} />
                    </MiniField>
                    <MiniField
                      id={vid("stock")}
                      label={ta("admin.prod.form.stock")}
                      className="col-span-2 sm:col-span-1"
                    >
                      <input
                        id={vid("stock")}
                        value={v.stock}
                        onChange={(x) =>
                          set("stock", x.target.value.replace(/\D/g, "").slice(0, 6))
                        }
                        inputMode="numeric"
                        className={cn(inputClass, "num")}
                      />
                    </MiniField>
                  </div>
                  {v.reserved > 0 ? (
                    <p className="mt-2 text-caption text-ink-3">
                      {ta("admin.prod.form.reserved", { count: v.reserved })}
                    </p>
                  ) : null}
                  {e ? (
                    <p id={`${formId}-v-${v.rid}-error`} className="mt-2 text-body-sm text-danger">
                      {e}
                    </p>
                  ) : null}
                </fieldset>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-caption text-ink-3">{ta("admin.prod.form.mrpHint")}</p>
        {variants.length < MAX_VARIANTS ? (
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => setVariants((all) => [...all, emptyVariant(newRid())])}
          >
            <Plus size={16} aria-hidden />
            {ta("admin.prod.form.addVariant")}
          </Button>
        ) : null}
      </Section>

      <Section
        title={
          <>
            {ta("admin.prod.field.specs")} <Optional />
          </>
        }
        desc={ta("admin.prod.form.specsDesc")}
      >
        {specs.length ? (
          <ul
            className="flex flex-col gap-2"
            aria-describedby={err("specs") ? `${f("specs")}-error` : undefined}
          >
            {specs.map((s, i) => (
              <li
                key={s.rid}
                className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2"
              >
                <input
                  value={s.label}
                  onChange={(e) =>
                    setSpecs((all) =>
                      all.map((x) => (x.rid === s.rid ? { ...x, label: e.target.value } : x)),
                    )
                  }
                  list={`${formId}-spec-names`}
                  maxLength={40}
                  aria-label={ta("admin.prod.form.specName", { n: i + 1 })}
                  placeholder={ta("admin.prod.form.specNamePlaceholder")}
                  className={inputClass}
                  id={i === 0 ? f("specs") : undefined}
                />
                <input
                  value={s.value}
                  onChange={(e) =>
                    setSpecs((all) =>
                      all.map((x) => (x.rid === s.rid ? { ...x, value: e.target.value } : x)),
                    )
                  }
                  maxLength={200}
                  aria-label={ta("admin.prod.form.specValue", { n: i + 1 })}
                  placeholder={ta("admin.prod.form.specValuePlaceholder")}
                  className={inputClass}
                />
                <IconButton
                  label={ta("admin.prod.form.removeSpec", { n: i + 1 })}
                  onClick={() => setSpecs((all) => all.filter((x) => x.rid !== s.rid))}
                  danger
                >
                  <X size={16} aria-hidden />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : null}
        <datalist id={`${formId}-spec-names`}>
          {SPEC_SUGGESTIONS.map((s) => (
            <option key={s.key} value={s.label} />
          ))}
        </datalist>
        {err("specs") ? (
          <p id={`${f("specs")}-error`} className="mt-2 text-body-sm text-danger">
            {err("specs")}
          </p>
        ) : null}
        {specs.length < MAX_SPECS ? (
          <Button
            variant="secondary"
            className={specs.length ? "mt-3" : undefined}
            onClick={() => setSpecs((all) => [...all, { rid: newRid(), label: "", value: "" }])}
          >
            <Plus size={16} aria-hidden />
            {ta("admin.prod.form.addSpec")}
          </Button>
        ) : null}
      </Section>

      <Section title={ta("admin.prod.form.noteTitle")} desc={ta("admin.prod.form.noteDesc")}>
        <FormField
          id={f("note")}
          label={ta("admin.prod.form.noteLabel")}
          error={err("note")}
          hint={ta("admin.prod.form.noteHint")}
        >
          <textarea
            id={f("note")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={300}
            placeholder={ta("admin.prod.form.notePlaceholder")}
            className={cn(inputClass, "h-auto py-2.5")}
            aria-invalid={Boolean(err("note")) || undefined}
            aria-describedby={described("note")}
          />
        </FormField>
      </Section>

      {editing ? (
        <SaveBar
          dirty={dirty}
          saving={busy}
          onSave={() => void save()}
          onDiscard={onDiscard}
          saveLabel={ta("admin.prod.form.saveEdit")}
          message={ta("admin.prod.form.unsaved")}
        />
      ) : (
        <div className="flex flex-col gap-3 rounded-md border border-line bg-surface p-4 sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 text-body-sm text-ink-2">{ta("admin.prod.form.goesLive")}</p>
          <Button type="submit" loading={busy} disabled={uploading > 0} className="max-sm:w-full">
            {ta("admin.prod.form.saveNew")}
          </Button>
        </div>
      )}
      {editing && !dirty ? (
        <p className="text-caption text-ink-3">{ta("admin.prod.form.editHint")}</p>
      ) : null}
    </form>
  );
}

/* Small pieces --------------------------------------------------------------------------------------------- */

function Section({
  title,
  desc,
  children,
  tone,
}: {
  title: ReactNode;
  desc?: string;
  children: ReactNode;
  tone?: "navy";
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "min-w-0 rounded-md border bg-surface p-4 sm:p-5",
        tone === "navy" ? "border-navy/20" : "border-line",
      )}
    >
      <h2 id={id} className="text-body font-semibold text-ink">
        {title}
      </h2>
      {desc ? (
        <p className="mt-0.5 mb-4 text-body-sm text-ink-2">{desc}</p>
      ) : (
        <div className="mb-4" />
      )}
      {children}
    </section>
  );
}

function Optional() {
  return <span className="font-normal text-ink-3">{ta("admin.prod.form.optional")}</span>;
}

function FormField({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-body-sm text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-caption text-ink-3">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function MiniField({
  id,
  label,
  children,
  className,
}: {
  id: string;
  label: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label htmlFor={id} className="text-caption font-medium text-ink-2">
        {label}
      </label>
      {children}
    </div>
  );
}

function Hint({ id, error, children }: { id: string; error?: string; children: ReactNode }) {
  return error ? (
    <p id={`${id}-error`} className="mt-2 text-body-sm text-danger">
      {error}
    </p>
  ) : (
    <p id={`${id}-hint`} className="mt-2 text-caption text-ink-3">
      {children}
    </p>
  );
}

function MoneyInput({
  id,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <div className="relative min-w-0">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-body text-ink-3"
      >
        ₹
      </span>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, "").slice(0, 10))}
        inputMode="decimal"
        autoComplete="off"
        className={cn(inputClass, "num pl-7")}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      />
    </div>
  );
}

function IconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-sm border border-line bg-surface text-ink-2 transition-colors hover:border-control hover:text-ink disabled:cursor-not-allowed disabled:opacity-40",
        danger && "hover:border-danger/40 hover:text-danger",
      )}
    >
      {children}
    </button>
  );
}

function CheckRow({
  id,
  checked,
  onChange,
  invalid,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  invalid?: boolean;
  children: ReactNode;
}) {
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-sm py-2">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className="mt-0.5 size-[1.125rem] shrink-0 cursor-pointer rounded-xs accent-navy"
      />
      <span className="text-body-sm text-ink">{children}</span>
    </label>
  );
}

/* Shop picker ---------------------------------------------------------------------------------------------- */

function StorePicker({
  id,
  value,
  onChange,
  locked,
  error,
}: {
  id: string;
  value: StoreOption | null;
  onChange: (s: StoreOption | null) => void;
  locked: boolean;
  error?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<StoreOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const listId = `${id}-list`;

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const t = window.setTimeout(async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const r = await clientApi.admin.catalog.stores({ q: q.trim() || undefined });
        if (alive) {
          setOptions(r);
          setActive(r.length ? 0 : -1);
        }
      } catch (e) {
        if (alive) setLoadError(errorMessage(e));
      } finally {
        if (alive) setLoading(false);
      }
    }, 220);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [q, open]);

  const choose = (s: StoreOption) => {
    onChange(s);
    setOpen(false);
    setQ("");
  };

  if (value)
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-sm border border-line bg-sunken/40 px-3 py-2.5">
        <Storefront size={22} aria-hidden className="shrink-0 text-navy" />
        <div className="min-w-0 flex-1">
          <p id={id} tabIndex={-1} className="truncate font-medium text-ink outline-none">
            {value.name}
          </p>
          {value.locality || value.sellerStatus ? (
            <p className="truncate text-caption text-ink-3">
              {[
                value.locality,
                value.sellerStatus && value.sellerStatus !== "active"
                  ? ta("admin.prod.form.shopNotLive")
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
        </div>
        {!locked ? (
          <Button
            variant="secondary"
            size="sm"
            className="h-11"
            onClick={() => {
              onChange(null);
              setOpen(true);
              requestAnimationFrame(() => input.current?.focus());
            }}
          >
            {ta("admin.prod.form.changeShop")}
          </Button>
        ) : (
          <p className="w-full text-caption text-ink-3">{ta("admin.prod.form.shopLocked")}</p>
        )}
      </div>
    );

  return (
    <div className="relative min-w-0">
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {ta("admin.prod.form.shopLabel")}
      </label>
      <input
        ref={input}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={
          open && active >= 0 && options[active] ? `${listId}-${options[active].id}` : undefined
        }
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={error ? `${id}-error` : `${id}-hint`}
        value={q}
        placeholder={ta("admin.prod.form.shopPlaceholder")}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(options.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter" && open && options[active]) {
            e.preventDefault();
            choose(options[active]);
          } else if (e.key === "Escape") setOpen(false);
        }}
        className={cn(inputClass, "mt-1.5")}
      />
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-body-sm text-danger">
          {error}
        </p>
      ) : (
        <p id={`${id}-hint`} className="mt-1.5 text-caption text-ink-3">
          {ta("admin.prod.form.shopHint")}
        </p>
      )}
      {open ? (
        <div
          id={listId}
          role="listbox"
          aria-label={ta("admin.prod.form.shopResults")}
          className="absolute inset-x-0 top-[4.75rem] z-30 max-h-72 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-e2"
        >
          {loading && !options.length ? (
            <div
              role="presentation"
              className="flex items-center gap-2 px-3 py-3 text-body-sm text-ink-3"
            >
              <Spinner /> {ta("admin.prod.common.loading")}
            </div>
          ) : loadError ? (
            <div role="presentation" className="px-3 py-3 text-body-sm text-danger">
              {loadError}
            </div>
          ) : options.length === 0 ? (
            <div role="presentation" className="px-3 py-3 text-body-sm text-ink-3">
              {ta("admin.prod.form.noShops")}
            </div>
          ) : (
            options.map((s, i) => (
              // Options aren't focusable: the input keeps focus and drives them (aria-activedescendant).
              <div
                key={s.id}
                id={`${listId}-${s.id}`}
                role="option"
                aria-selected={i === active}
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(s);
                }}
                onMouseEnter={() => setActive(i)}
                className={cn(
                  "flex min-h-11 cursor-pointer flex-col justify-center px-3 py-2",
                  i === active ? "bg-navy-subtle" : "hover:bg-sunken",
                )}
              >
                <span className="truncate text-body-sm font-medium text-ink">{s.name}</span>
                <span className="truncate text-caption text-ink-3">
                  {[
                    s.locality,
                    s.isPlatformOwned ? ta("admin.prod.list.ownShop") : "",
                    s.sellerStatus !== "active" ? ta("admin.prod.form.shopNotLive") : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
