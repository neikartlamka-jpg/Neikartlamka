"use client";

/**
 * Own-store product forms: the add-product page (photos, details, specifications, packaging declarations,
 * sizes/prices/opening stock; Save as draft or Publish) and the details editor on a product's page.
 * Client checks mirror the API contract (admin-own-store.ts) so most mistakes are caught before sending;
 * whatever the server still refuses is shown above the actions.
 */
import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash, WarningCircle } from "@phosphor-icons/react";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { Panel } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { pctText, rupeesToPaise } from "./bits";
import { PhotoPicker } from "./photo-picker";

export type OwnCategory = {
  id: string;
  name: string;
  parent: string;
  gstRateBps: number;
  isSecondHand: boolean;
  requiresLegalMetrology: boolean;
};

type Legal = {
  manufacturer: string;
  packer: string;
  importer: string;
  netQuantity: string;
  mfgMonthYear: string;
  bestBefore: string;
  consumerCare: string;
};
const EMPTY_LEGAL: Legal = {
  manufacturer: "",
  packer: "",
  importer: "",
  netQuantity: "",
  mfgMonthYear: "",
  bestBefore: "",
  consumerCare: "",
};

type Spec = { id: string; key: string; value: string };

export type Details = {
  imageKeys: string[];
  title: string;
  brand: string;
  categoryId: string;
  description: string;
  countryOfOrigin: string;
  specs: Spec[];
  legal: Legal;
};

type VariantRow = {
  id: string;
  size: string;
  colour: string;
  sku: string;
  price: string;
  mrp: string;
  cost: string;
  opening: string;
};

type Errors = Record<string, string>;

let seq = 0;
/** Ids for rows staff add (client only). Rows present at first render use fixed ids so SSR and hydration match. */
const rowId = () => `n${++seq}`;
const SKU_RE = /^[A-Za-z0-9._/-]*$/;

const emptyVariant = (id = rowId()): VariantRow => ({
  id,
  size: "",
  colour: "",
  sku: "",
  price: "",
  mrp: "",
  cost: "",
  opening: "0",
});

function checkDetails(d: Details, cat: OwnCategory | undefined, publish: boolean): Errors {
  const e: Errors = {};
  if (d.imageKeys.length === 0) e.photos = ta("admin.ownStore.form.errPhoto");
  const t = d.title.trim();
  if (t.length < 3 || t.length > 120) e.title = ta("admin.ownStore.form.errTitle");
  if (!cat) e.category = ta("admin.ownStore.form.errCategory");
  const seen = new Set<string>();
  d.specs.forEach((s, i) => {
    const k = s.key.trim();
    if (!k && !s.value.trim()) return; // blank rows are dropped on save
    if (!k || !s.value.trim()) e[`spec.${i}`] = ta("admin.ownStore.form.errSpec");
    else if (seen.has(k.toLowerCase())) e[`spec.${i}`] = ta("admin.ownStore.form.errSpecDup");
    seen.add(k.toLowerCase());
  });
  if (publish && cat?.requiresLegalMetrology) {
    const l = d.legal;
    if (!l.manufacturer.trim() && !l.packer.trim() && !l.importer.trim())
      e["legal.maker"] = ta("admin.ownStore.form.errMaker");
    if (!l.netQuantity.trim()) e["legal.netQuantity"] = ta("admin.ownStore.form.errRequired");
    if (!l.consumerCare.trim()) e["legal.consumerCare"] = ta("admin.ownStore.form.errRequired");
  }
  return e;
}

function checkVariants(rows: VariantRow[]): Errors {
  const e: Errors = {};
  const seen = new Set<string>();
  rows.forEach((v, i) => {
    const price = rupeesToPaise(v.price);
    const mrp = rupeesToPaise(v.mrp);
    if (price === null || price < 100) e[`v.${i}.price`] = ta("admin.ownStore.form.errMoney");
    if (mrp === null || mrp < 100) e[`v.${i}.mrp`] = ta("admin.ownStore.form.errMoney");
    if (price !== null && mrp !== null && price >= 100 && mrp >= 100 && price > mrp)
      e[`v.${i}.price`] = ta("admin.ownStore.form.errPriceAboveMrp");
    if (v.cost.trim() && rupeesToPaise(v.cost) === null)
      e[`v.${i}.cost`] = ta("admin.ownStore.form.errCost");
    if (!/^\d{1,6}$/.test(v.opening.trim()) || Number(v.opening) > 100_000)
      e[`v.${i}.opening`] = ta("admin.ownStore.form.errQty");
    if (!SKU_RE.test(v.sku.trim())) e[`v.${i}.sku`] = ta("admin.ownStore.form.errSku");
    const key = `${v.size.trim().toLowerCase()}|${v.colour.trim().toLowerCase()}`;
    if (seen.has(key)) e[`v.${i}.size`] = ta("admin.ownStore.form.errDupVariant");
    seen.add(key);
  });
  return e;
}

const cleanSpecs = (specs: Spec[]) =>
  specs.map((s) => ({ key: s.key.trim(), value: s.value.trim() })).filter((s) => s.key || s.value);

const focusFirstError = (form: HTMLFormElement | null) =>
  requestAnimationFrame(() =>
    form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus({ preventScroll: false }),
  );

// Fields ------------------------------------------------------------------------------------------------------------

function TextField({
  id,
  label,
  hint,
  error,
  value,
  onChange,
  maxLength,
  inputMode,
  multiline,
  className,
  autoComplete = "off",
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  value: string;
  onChange: (v: string) => void;
  maxLength?: number;
  inputMode?: "text" | "decimal" | "numeric";
  multiline?: boolean;
  className?: string;
  autoComplete?: string;
}) {
  const describedBy =
    [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;
  const common = {
    id,
    value,
    maxLength,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    autoComplete,
  } as const;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {label}
      </label>
      {multiline ? (
        <textarea
          {...common}
          rows={5}
          onChange={(e) => onChange(e.target.value)}
          className={cn(inputClass, "leading-relaxed h-auto min-h-32 resize-y py-2.5")}
        />
      ) : (
        <input
          {...common}
          type="text"
          inputMode={inputMode}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            inputClass,
            inputMode === "decimal" || inputMode === "numeric" ? "tabular-nums" : "",
          )}
        />
      )}
      {hint ? (
        <FieldHint id={`${id}-hint`} className="mt-0">
          {hint}
        </FieldHint>
      ) : null}
      {error ? (
        <FieldHint id={`${id}-err`} tone="error" className="mt-0">
          {error}
        </FieldHint>
      ) : null}
    </div>
  );
}

function CategorySelect({
  id,
  categories,
  value,
  onChange,
  error,
}: {
  id: string;
  categories: OwnCategory[];
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  const usable = categories.filter((c) => !c.isSecondHand);
  const top = usable.filter((c) => !c.parent);
  const groups = new Map<string, OwnCategory[]>();
  for (const c of usable.filter((c) => c.parent))
    groups.set(c.parent, [...(groups.get(c.parent) ?? []), c]);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {ta("admin.ownStore.form.category")}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-err` : ""}`}
        className={cn(inputClass, "pr-8")}
      >
        <option value="">{ta("admin.ownStore.form.categoryPick")}</option>
        {top.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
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
      <FieldHint id={`${id}-hint`} className="mt-0">
        {ta("admin.ownStore.form.categoryHint")}
      </FieldHint>
      {error ? (
        <FieldHint id={`${id}-err`} tone="error" className="mt-0">
          {error}
        </FieldHint>
      ) : null}
    </div>
  );
}

const iconBtn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-sm border border-line bg-surface text-ink-2 hover:border-danger hover:text-danger";

/** Photos, name, brand, category, description, specifications and (when the category needs them) declarations. */
function DetailsSections({
  value,
  set,
  categories,
  errors,
}: {
  value: Details;
  /** Functional updates only: a photo upload that finishes late must not undo what staff typed meanwhile. */
  set: (update: (d: Details) => Partial<Details>) => void;
  categories: OwnCategory[];
  errors: Errors;
}) {
  const id = useId();
  const cat = categories.find((c) => c.id === value.categoryId);
  const setLegal = (patch: Partial<Legal>) => set((d) => ({ legal: { ...d.legal, ...patch } }));
  const setSpec = (i: number, patch: Partial<Spec>) =>
    set((d) => ({ specs: d.specs.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));

  return (
    <>
      <Panel title={ta("admin.ownStore.form.photos")} id={`${id}-photos`}>
        <PhotoPicker
          value={value.imageKeys}
          onChange={(update) => set((d) => ({ imageKeys: update(d.imageKeys) }))}
          error={errors.photos}
        />
      </Panel>

      <Panel title={ta("admin.ownStore.form.details")} id={`${id}-details`}>
        <div className="grid gap-5 md:grid-cols-2">
          <TextField
            id={`${id}-title`}
            label={ta("admin.ownStore.form.title")}
            hint={ta("admin.ownStore.form.titleHint")}
            error={errors.title}
            value={value.title}
            onChange={(title) => set(() => ({ title }))}
            maxLength={120}
            className="md:col-span-2"
          />
          <CategorySelect
            id={`${id}-cat`}
            categories={categories}
            value={value.categoryId}
            onChange={(categoryId) => set(() => ({ categoryId }))}
            error={errors.category}
          />
          <TextField
            id={`${id}-brand`}
            label={ta("admin.ownStore.form.optional", { label: ta("admin.ownStore.form.brand") })}
            hint={ta("admin.ownStore.form.brandHint")}
            value={value.brand}
            onChange={(brand) => set(() => ({ brand }))}
            maxLength={60}
          />
          <TextField
            id={`${id}-desc`}
            label={ta("admin.ownStore.form.optional", {
              label: ta("admin.ownStore.form.description"),
            })}
            hint={ta("admin.ownStore.form.descriptionHint")}
            value={value.description}
            onChange={(description) => set(() => ({ description }))}
            maxLength={4000}
            multiline
            className="md:col-span-2"
          />
          <TextField
            id={`${id}-origin`}
            label={ta("admin.ownStore.form.countryOfOrigin")}
            value={value.countryOfOrigin}
            onChange={(countryOfOrigin) => set(() => ({ countryOfOrigin }))}
            maxLength={60}
            autoComplete="country-name"
          />
        </div>
      </Panel>

      <Panel title={ta("admin.ownStore.form.specs")} id={`${id}-specs`}>
        <p className="mb-4 text-body-sm text-ink-3">{ta("admin.ownStore.form.specsHint")}</p>
        {value.specs.length ? (
          <ul className="mb-4 flex flex-col gap-3">
            {value.specs.map((s, i) => (
              <li key={s.id} className="min-w-0">
                <fieldset className="flex min-w-0 items-end gap-2">
                  <legend className="sr-only">
                    {ta("admin.ownStore.form.specRow", { n: i + 1 })}
                  </legend>
                  <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                    <TextField
                      id={`${id}-sk${s.id}`}
                      label={ta("admin.ownStore.form.specName")}
                      value={s.key}
                      onChange={(key) => setSpec(i, { key })}
                      maxLength={40}
                    />
                    <TextField
                      id={`${id}-sv${s.id}`}
                      label={ta("admin.ownStore.form.specValue")}
                      value={s.value}
                      onChange={(v) => setSpec(i, { value: v })}
                      maxLength={200}
                      error={errors[`spec.${i}`]}
                    />
                  </div>
                  <button
                    type="button"
                    className={cn(iconBtn, errors[`spec.${i}`] ? "mb-7" : "")}
                    aria-label={ta("admin.ownStore.form.removeSpec", { n: i + 1 })}
                    onClick={() => set((d) => ({ specs: d.specs.filter((_, j) => j !== i) }))}
                  >
                    <Trash size={16} aria-hidden />
                  </button>
                </fieldset>
              </li>
            ))}
          </ul>
        ) : null}
        {value.specs.length < 30 ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              set((d) => ({ specs: [...d.specs, { id: rowId(), key: "", value: "" }] }))
            }
          >
            <Plus size={16} aria-hidden />
            {ta("admin.ownStore.form.addSpec")}
          </Button>
        ) : null}
      </Panel>

      {cat?.requiresLegalMetrology ? (
        <Panel title={ta("admin.ownStore.form.legal")} id={`${id}-legal`}>
          <p className="mb-4 text-body-sm text-ink-3">{ta("admin.ownStore.form.legalHint")}</p>
          <div className="grid gap-5 md:grid-cols-3">
            {(["manufacturer", "packer", "importer"] as const).map((k) => (
              <TextField
                key={k}
                id={`${id}-l${k}`}
                label={ta(`admin.ownStore.form.${k}`)}
                value={value.legal[k]}
                onChange={(v) => setLegal({ [k]: v })}
                maxLength={200}
                error={k === "manufacturer" ? errors["legal.maker"] : undefined}
              />
            ))}
          </div>
          <FieldHint className="mb-5">{ta("admin.ownStore.form.makerHint")}</FieldHint>
          <div className="grid gap-5 md:grid-cols-2">
            <TextField
              id={`${id}-lnet`}
              label={ta("admin.ownStore.form.netQuantity")}
              hint={ta("admin.ownStore.form.netQuantityHint")}
              error={errors["legal.netQuantity"]}
              value={value.legal.netQuantity}
              onChange={(netQuantity) => setLegal({ netQuantity })}
              maxLength={40}
            />
            <TextField
              id={`${id}-lcare`}
              label={ta("admin.ownStore.form.consumerCare")}
              hint={ta("admin.ownStore.form.consumerCareHint")}
              error={errors["legal.consumerCare"]}
              value={value.legal.consumerCare}
              onChange={(consumerCare) => setLegal({ consumerCare })}
              maxLength={200}
            />
            <TextField
              id={`${id}-lmfg`}
              label={ta("admin.ownStore.form.optional", {
                label: ta("admin.ownStore.form.mfgMonthYear"),
              })}
              value={value.legal.mfgMonthYear}
              onChange={(mfgMonthYear) => setLegal({ mfgMonthYear })}
              maxLength={40}
            />
            <TextField
              id={`${id}-lbb`}
              label={ta("admin.ownStore.form.optional", {
                label: ta("admin.ownStore.form.bestBefore"),
              })}
              value={value.legal.bestBefore}
              onChange={(bestBefore) => setLegal({ bestBefore })}
              maxLength={60}
            />
          </div>
        </Panel>
      ) : null}
    </>
  );
}

/** "Margin 25% (₹50 on each)" / "Selling below cost" / "20% off MRP" under a price row. */
export function MarginHint({
  price,
  mrp,
  cost,
}: {
  price: number | null;
  mrp: number | null;
  cost: number | null;
}) {
  if (price === null || price < 100) return null;
  const parts: ReactNode[] = [];
  if (cost !== null) {
    const m = price - cost;
    parts.push(
      m < 0 ? (
        <span key="m" className="font-medium text-danger">
          {ta("admin.ownStore.form.belowCost", { amount: money(-m) })}
        </span>
      ) : (
        <span key="m" className="font-medium text-success">
          {ta("admin.ownStore.form.margin", { pct: pctText(m / price), amount: money(m) })}
        </span>
      ),
    );
  }
  if (mrp !== null && mrp > price)
    parts.push(
      <span key="d">
        {ta("admin.ownStore.form.discount", { pct: pctText((mrp - price) / mrp) })}
      </span>,
    );
  if (!parts.length) return null;
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-ink-2" aria-live="polite">
      {parts}
    </p>
  );
}

function VariantsEditor({
  rows,
  onChange,
  errors,
}: {
  rows: VariantRow[];
  onChange: (rows: VariantRow[]) => void;
  errors: Errors;
}) {
  const id = useId();
  const set = (i: number, patch: Partial<VariantRow>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Panel title={ta("admin.ownStore.form.variants")} id={`${id}-variants`}>
      <p className="mb-4 text-body-sm text-ink-3">{ta("admin.ownStore.form.variantsHint")}</p>
      <ol className="flex flex-col gap-4">
        {rows.map((v, i) => {
          const f = (k: string) => `${id}-${v.id}-${k}`;
          const e = (k: string) => errors[`v.${i}.${k}`];
          return (
            <li key={v.id} className="min-w-0 rounded-md border border-line bg-canvas p-3 sm:p-4">
              <fieldset className="min-w-0">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <legend className="text-body-sm font-semibold text-ink">
                    {ta("admin.ownStore.form.variantN", { n: i + 1 })}
                  </legend>
                  {rows.length > 1 ? (
                    <button
                      type="button"
                      className={iconBtn}
                      aria-label={ta("admin.ownStore.form.removeVariant", { n: i + 1 })}
                      onClick={() => onChange(rows.filter((_, j) => j !== i))}
                    >
                      <Trash size={16} aria-hidden />
                    </button>
                  ) : null}
                </div>
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  <TextField
                    id={f("size")}
                    label={ta("admin.ownStore.form.optional", {
                      label: ta("admin.ownStore.form.size"),
                    })}
                    value={v.size}
                    onChange={(size) => set(i, { size })}
                    maxLength={40}
                    error={e("size")}
                  />
                  <TextField
                    id={f("colour")}
                    label={ta("admin.ownStore.form.optional", {
                      label: ta("admin.ownStore.form.colour"),
                    })}
                    value={v.colour}
                    onChange={(colour) => set(i, { colour })}
                    maxLength={40}
                  />
                  <TextField
                    id={f("sku")}
                    label={ta("admin.ownStore.form.optional", {
                      label: ta("admin.ownStore.form.sku"),
                    })}
                    hint={ta("admin.ownStore.form.skuHint")}
                    value={v.sku}
                    onChange={(sku) => set(i, { sku })}
                    maxLength={40}
                    error={e("sku")}
                  />
                  <TextField
                    id={f("price")}
                    label={ta("admin.ownStore.form.price")}
                    value={v.price}
                    onChange={(price) => set(i, { price })}
                    inputMode="decimal"
                    maxLength={13}
                    error={e("price")}
                  />
                  <TextField
                    id={f("mrp")}
                    label={ta("admin.ownStore.form.mrp")}
                    value={v.mrp}
                    onChange={(mrp) => set(i, { mrp })}
                    inputMode="decimal"
                    maxLength={13}
                    error={e("mrp")}
                  />
                  <TextField
                    id={f("cost")}
                    label={ta("admin.ownStore.form.optional", {
                      label: ta("admin.ownStore.form.cost"),
                    })}
                    hint={ta("admin.ownStore.form.costHint")}
                    value={v.cost}
                    onChange={(cost) => set(i, { cost })}
                    inputMode="decimal"
                    maxLength={13}
                    error={e("cost")}
                  />
                  <TextField
                    id={f("opening")}
                    label={ta("admin.ownStore.form.opening")}
                    hint={ta("admin.ownStore.form.openingHint")}
                    value={v.opening}
                    onChange={(opening) => set(i, { opening })}
                    inputMode="numeric"
                    maxLength={6}
                    error={e("opening")}
                  />
                </div>
                <div className="mt-3">
                  <MarginHint
                    price={rupeesToPaise(v.price)}
                    mrp={rupeesToPaise(v.mrp)}
                    cost={v.cost.trim() ? rupeesToPaise(v.cost) : null}
                  />
                </div>
              </fieldset>
            </li>
          );
        })}
      </ol>
      {rows.length < 30 ? (
        <Button
          type="button"
          variant="secondary"
          className="mt-4"
          onClick={() => onChange([...rows, emptyVariant()])}
        >
          <Plus size={16} aria-hidden />
          {ta("admin.ownStore.form.addVariant")}
        </Button>
      ) : (
        <FieldHint>{ta("admin.ownStore.form.errMaxVariants")}</FieldHint>
      )}
    </Panel>
  );
}

function FormError({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-md border border-danger/40 bg-danger-subtle px-4 py-3 text-body-sm font-medium text-danger"
    >
      <WarningCircle size={18} weight="fill" aria-hidden className="mt-px shrink-0" />
      {text}
    </p>
  );
}

// Add product -------------------------------------------------------------------------------------------------------

export function NewProductForm({ categories }: { categories: OwnCategory[] }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [d, setD] = useState<Details>({
    imageKeys: [],
    title: "",
    brand: "",
    categoryId: "",
    description: "",
    countryOfOrigin: "India",
    specs: [],
    legal: EMPTY_LEGAL,
  });
  const [rows, setRows] = useState<VariantRow[]>(() => [emptyVariant("v0")]);
  const [busy, setBusy] = useState<"draft" | "publish" | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  // null until the first save attempt; then whether that attempt was "Publish" (declarations required) or a draft.
  const [attempt, setAttempt] = useState<boolean | null>(null);

  const cat = categories.find((c) => c.id === d.categoryId);
  const validate = (publish: boolean, details = d, vrows = rows) => ({
    ...checkDetails(
      details,
      categories.find((c) => c.id === details.categoryId),
      publish,
    ),
    ...checkVariants(vrows),
  });
  // Marks show after the first attempt and are re-checked on every render, so they clear the moment a field is fixed.
  const errors: Errors = attempt === null ? {} : validate(attempt);
  const set = (update: (d: Details) => Partial<Details>) =>
    setD((prev) => ({ ...prev, ...update(prev) }));

  async function save(publish: boolean) {
    setAttempt(publish);
    setServerError(null);
    const e = validate(publish);
    if (Object.keys(e).length) {
      focusFirstError(form.current);
      return;
    }
    setBusy(publish ? "publish" : "draft");
    try {
      const res = await clientApi.admin.ownStore.createProduct({
        title: d.title.trim(),
        categoryId: d.categoryId,
        description: d.description.trim(),
        brand: d.brand.trim(),
        imageKeys: d.imageKeys,
        specs: cleanSpecs(d.specs),
        legal: cat?.requiresLegalMetrology ? d.legal : undefined,
        countryOfOrigin: d.countryOfOrigin.trim() || "India",
        publish,
        variants: rows.map((v) => ({
          size: v.size.trim(),
          colour: v.colour.trim(),
          sku: v.sku.trim(),
          pricePaise: rupeesToPaise(v.price)!,
          mrpPaise: rupeesToPaise(v.mrp)!,
          costPaise: v.cost.trim() ? rupeesToPaise(v.cost) : null,
          openingStock: Number(v.opening.trim() || "0"),
        })),
      });
      toast(
        ta(publish ? "admin.ownStore.form.created" : "admin.ownStore.form.draftSaved"),
        "success",
      );
      router.push(`/own-store/products/${res.id}`);
    } catch (err) {
      setServerError(ta("admin.ownStore.form.saveError", { message: errorMessage(err) }));
      setBusy(null);
    }
  }

  return (
    <form
      ref={form}
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save(true);
      }}
    >
      <DetailsSections value={d} set={set} categories={categories} errors={errors} />
      <VariantsEditor rows={rows} onChange={setRows} errors={errors} />
      <div className="backdrop-blur sticky bottom-0 z-10 -mx-4 flex flex-col gap-3 border-t border-line bg-surface/95 px-4 py-3 md:mx-0 md:rounded-md md:border">
        <FormError
          text={
            serverError ?? (Object.keys(errors).length ? ta("admin.ownStore.form.fixErrors") : null)
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-56 text-caption text-ink-3">
            {ta("admin.ownStore.form.publishHint")}
          </p>
          <div className="flex w-full gap-2 sm:w-auto">
            <Button
              type="button"
              variant="secondary"
              className="flex-1 sm:flex-none"
              loading={busy === "draft"}
              disabled={busy !== null}
              onClick={() => void save(false)}
            >
              {ta("admin.ownStore.form.saveDraft")}
            </Button>
            <Button
              type="submit"
              className="flex-1 sm:flex-none"
              loading={busy === "publish"}
              disabled={busy !== null}
            >
              {ta("admin.ownStore.form.publish")}
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
}

// Edit details ------------------------------------------------------------------------------------------------------

export type EditableProduct = {
  id: string;
  status: string;
  title: string;
  categoryId: string;
  description: string;
  brand: string;
  imageKeys: string[];
  specs: { key: string; value: string }[];
  legal: Legal;
  countryOfOrigin: string;
};

const toDetails = (p: EditableProduct): Details => ({
  imageKeys: p.imageKeys,
  title: p.title,
  brand: p.brand,
  categoryId: p.categoryId,
  description: p.description,
  countryOfOrigin: p.countryOfOrigin,
  specs: p.specs.map((s, i) => ({ id: `s${i}`, ...s })),
  legal: { ...EMPTY_LEGAL, ...p.legal },
});

const comparable = (d: Details) => JSON.stringify({ ...d, specs: cleanSpecs(d.specs) });

/** The product page's details editor: changes apply at once (no approval for the own store). */
export function EditDetailsForm({
  product,
  categories,
}: {
  product: EditableProduct;
  categories: OwnCategory[];
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [base, setBase] = useState(() => toDetails(product));
  const [d, setD] = useState(base);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const live = product.status === "active";
  const dirty = comparable(d) !== comparable(base);
  const errors: Errors = checked
    ? checkDetails(
        d,
        categories.find((c) => c.id === d.categoryId),
        live,
      )
    : {};
  const set = (update: (d: Details) => Partial<Details>) =>
    setD((prev) => ({ ...prev, ...update(prev) }));

  async function save() {
    setServerError(null);
    const cat = categories.find((c) => c.id === d.categoryId);
    const e = checkDetails(d, cat, live);
    setChecked(true);
    if (Object.keys(e).length) {
      focusFirstError(form.current);
      return;
    }
    setBusy(true);
    try {
      await clientApi.admin.ownStore.updateProduct({
        id: product.id,
        title: d.title.trim(),
        categoryId: d.categoryId,
        description: d.description.trim(),
        brand: d.brand.trim(),
        imageKeys: d.imageKeys,
        specs: cleanSpecs(d.specs),
        legal: cat?.requiresLegalMetrology ? d.legal : undefined,
        countryOfOrigin: d.countryOfOrigin.trim() || "India",
        submit: false,
        publish: false,
      });
      setBase(d);
      toast(ta("admin.ownStore.form.saved"), "success");
      router.refresh();
    } catch (err) {
      setServerError(ta("admin.ownStore.form.saveError", { message: errorMessage(err) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      ref={form}
      noValidate
      className="flex min-w-0 flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DetailsSections value={d} set={set} categories={categories} errors={errors} />
      <FormError
        text={
          serverError ?? (Object.keys(errors).length ? ta("admin.ownStore.form.fixErrors") : null)
        }
      />
      <SaveBar
        dirty={dirty}
        saving={busy}
        onSave={() => void save()}
        onDiscard={() => {
          setD(base);
          setChecked(false);
          setServerError(null);
        }}
      />
    </form>
  );
}
