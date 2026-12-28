"use client";

/**
 * Sizes, prices and stock of one own-store product. Prices, cost, SKU and the low-stock level are edited here;
 * stock itself only moves through Inventory (receive stock, adjustments), so every unit stays accounted for.
 */
import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowsDownUp, PencilSimple, Plus, Truck } from "@phosphor-icons/react";
import type { OwnVariant } from "@toumun/contracts";
import { Button, buttonClass, cn, inputClass } from "@toumun/ui-web";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldHint } from "@/components/field-hint";
import { toast } from "@/components/toast";
import { Chip, Panel } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { paiseToRupees, pctText, rupeesToPaise } from "./bits";
import { MarginHint } from "./product-form";

type Draft = {
  size: string;
  colour: string;
  sku: string;
  price: string;
  mrp: string;
  cost: string;
  lowAt: string;
  opening: string;
};

const toDraft = (v?: OwnVariant): Draft => ({
  size: v?.size ?? "",
  colour: v?.colour ?? "",
  sku: v?.sku ?? "",
  price: paiseToRupees(v?.pricePaise),
  mrp: paiseToRupees(v?.mrpPaise),
  cost: paiseToRupees(v?.costPaise),
  lowAt: String(v?.lowStockAt ?? 5),
  opening: "0",
});

function check(d: Draft, isNew: boolean) {
  const e: Partial<Record<keyof Draft, string>> = {};
  const price = rupeesToPaise(d.price);
  const mrp = rupeesToPaise(d.mrp);
  if (price === null || price < 100) e.price = ta("admin.ownStore.form.errMoney");
  if (mrp === null || mrp < 100) e.mrp = ta("admin.ownStore.form.errMoney");
  if (!e.price && !e.mrp && price! > mrp!) e.price = ta("admin.ownStore.form.errPriceAboveMrp");
  if (d.cost.trim() && rupeesToPaise(d.cost) === null) e.cost = ta("admin.ownStore.form.errCost");
  if (!/^[A-Za-z0-9._/-]*$/.test(d.sku.trim())) e.sku = ta("admin.ownStore.form.errSku");
  if (!/^\d{1,5}$/.test(d.lowAt.trim()) || Number(d.lowAt) > 10_000)
    e.lowAt = ta("admin.ownStore.variants.errLowAt");
  if (isNew && (!/^\d{1,6}$/.test(d.opening.trim()) || Number(d.opening) > 100_000))
    e.opening = ta("admin.ownStore.form.errQty");
  return e;
}

function Input({
  id,
  label,
  value,
  onChange,
  error,
  hint,
  numeric,
  maxLength = 40,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: string;
  numeric?: "decimal" | "numeric";
  maxLength?: number;
}) {
  const describedBy =
    [hint ? `${id}-h` : null, error ? `${id}-e` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode={numeric}
        autoComplete="off"
        value={value}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={cn(inputClass, numeric && "tabular-nums")}
      />
      {hint ? (
        <FieldHint id={`${id}-h`} className="mt-0">
          {hint}
        </FieldHint>
      ) : null}
      {error ? (
        <FieldHint id={`${id}-e`} tone="error" className="mt-0">
          {error}
        </FieldHint>
      ) : null}
    </div>
  );
}

/** Edit an existing size/colour (variant given) or add a new one (no variant: asks for opening stock too). */
function VariantEditor({
  productId,
  variant,
  onDone,
}: {
  productId: string;
  variant?: OwnVariant;
  onDone: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [d, setD] = useState(() => toDraft(variant));
  const [errors, setErrors] = useState<ReturnType<typeof check>>({});
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const isNew = !variant;
  const set = (patch: Partial<Draft>) => {
    const next = { ...d, ...patch };
    setD(next);
    if (Object.keys(errors).length) setErrors(check(next, isNew));
  };

  async function save() {
    const e = check(d, isNew);
    setErrors(e);
    setServerError(null);
    if (Object.keys(e).length) {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLElement>(`[id^="${CSS.escape(id)}"][aria-invalid="true"]`)
          ?.focus(),
      );
      return;
    }
    setBusy(true);
    try {
      const res = await clientApi.admin.ownStore.saveVariant({
        productId,
        variantId: variant?.id,
        variant: {
          size: d.size.trim(),
          colour: d.colour.trim(),
          sku: d.sku.trim(),
          pricePaise: rupeesToPaise(d.price)!,
          mrpPaise: rupeesToPaise(d.mrp)!,
          costPaise: d.cost.trim() ? rupeesToPaise(d.cost) : null,
          openingStock: isNew ? Number(d.opening.trim() || "0") : 0,
        },
      });
      const lowAt = Number(d.lowAt);
      const variantId = variant?.id ?? res.id;
      if (lowAt !== (variant?.lowStockAt ?? 5))
        await clientApi.admin.ownStore.setLowStockAt({ variantId, lowStockAt: lowAt });
      toast(
        ta(isNew ? "admin.ownStore.variants.added" : "admin.ownStore.variants.saved"),
        "success",
      );
      onDone();
      router.refresh();
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const f = (k: string) => `${id}-${k}`;
  return (
    <form
      noValidate
      className="min-w-0"
      aria-label={
        isNew
          ? ta("admin.ownStore.variants.addTitle")
          : ta("admin.ownStore.variants.editLabel", {
              label: variant!.label || ta("admin.ownStore.variants.standard"),
            })
      }
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Input
          id={f("size")}
          label={ta("admin.ownStore.form.optional", { label: ta("admin.ownStore.form.size") })}
          value={d.size}
          onChange={(size) => set({ size })}
        />
        <Input
          id={f("colour")}
          label={ta("admin.ownStore.form.optional", { label: ta("admin.ownStore.form.colour") })}
          value={d.colour}
          onChange={(colour) => set({ colour })}
        />
        <Input
          id={f("sku")}
          label={ta("admin.ownStore.form.optional", { label: ta("admin.ownStore.form.sku") })}
          value={d.sku}
          onChange={(sku) => set({ sku })}
          error={errors.sku}
        />
        <Input
          id={f("low")}
          label={ta("admin.ownStore.variants.lowAt")}
          hint={ta("admin.ownStore.variants.lowAtHint")}
          value={d.lowAt}
          onChange={(lowAt) => set({ lowAt })}
          error={errors.lowAt}
          numeric="numeric"
          maxLength={6}
        />
        <Input
          id={f("price")}
          label={ta("admin.ownStore.form.price")}
          value={d.price}
          onChange={(price) => set({ price })}
          error={errors.price}
          numeric="decimal"
          maxLength={13}
        />
        <Input
          id={f("mrp")}
          label={ta("admin.ownStore.form.mrp")}
          value={d.mrp}
          onChange={(mrp) => set({ mrp })}
          error={errors.mrp}
          numeric="decimal"
          maxLength={13}
        />
        <Input
          id={f("cost")}
          label={ta("admin.ownStore.form.optional", { label: ta("admin.ownStore.form.cost") })}
          hint={ta("admin.ownStore.form.costHint")}
          value={d.cost}
          onChange={(cost) => set({ cost })}
          error={errors.cost}
          numeric="decimal"
          maxLength={13}
        />
        {isNew ? (
          <Input
            id={f("open")}
            label={ta("admin.ownStore.form.opening")}
            hint={ta("admin.ownStore.form.openingHint")}
            value={d.opening}
            onChange={(opening) => set({ opening })}
            error={errors.opening}
            numeric="numeric"
            maxLength={6}
          />
        ) : null}
      </div>
      <div className="mt-3">
        <MarginHint
          price={rupeesToPaise(d.price)}
          mrp={rupeesToPaise(d.mrp)}
          cost={d.cost.trim() ? rupeesToPaise(d.cost) : null}
        />
      </div>
      {serverError ? (
        <FieldHint tone="error" className="mt-3">
          {serverError}
        </FieldHint>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone} disabled={busy}>
          {ta("admin.ownStore.variants.cancel")}
        </Button>
        <Button type="submit" variant="secondary" loading={busy}>
          {isNew ? ta("admin.ownStore.variants.add") : ta("admin.ownStore.variants.save")}
        </Button>
      </div>
    </form>
  );
}

function Figure({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "danger" | "warning";
}) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-3">{label}</dt>
      <dd
        className={cn(
          "text-body font-semibold tabular-nums",
          tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-ink",
        )}
      >
        {value.toLocaleString("en-IN")}
      </dd>
    </div>
  );
}

const linkBtn = buttonClass({ variant: "ghost", size: "sm", className: "text-navy" });

export function VariantsPanel({
  productId,
  variants,
}: {
  productId: string;
  variants: OwnVariant[];
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const live = variants.filter((v) => v.isActive);
  return (
    <Panel
      id="variants"
      title={ta("admin.ownStore.variants.title")}
      action={
        <span className="text-caption text-ink-3">
          {ta("admin.ownStore.variants.count", { count: live.length })}
        </span>
      }
      bodyClassName="p-0"
    >
      <p className="border-b border-line px-4 py-3 text-caption text-ink-3">
        {ta("admin.ownStore.variants.stockNote")}
      </p>
      <ul className="divide-y divide-line">
        {variants.map((v) => {
          const label = v.label || ta("admin.ownStore.variants.standard");
          const stockTone =
            v.available <= 0 ? "danger" : v.available <= v.lowStockAt ? "warning" : undefined;
          return (
            <li key={v.id} className={cn("min-w-0 px-4 py-4", !v.isActive && "bg-sunken/60")}>
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-semibold break-words text-ink">
                    {label}
                    {!v.isActive ? <Chip>{ta("admin.ownStore.variants.inactive")}</Chip> : null}
                  </p>
                  <p className="mt-0.5 text-caption break-all text-ink-3">
                    {ta("admin.ownStore.variants.skuLine", { sku: v.sku || "—" })}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-semibold text-ink tabular-nums">{money(v.pricePaise)}</p>
                  <p className="text-caption text-ink-3 tabular-nums">
                    {v.mrpPaise > v.pricePaise ? (
                      <s>{ta("admin.ownStore.variants.mrpLine", { amount: money(v.mrpPaise) })}</s>
                    ) : (
                      ta("admin.ownStore.variants.mrpLine", { amount: money(v.mrpPaise) })
                    )}
                  </p>
                </div>
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
                <Figure label={ta("admin.ownStore.variants.onHand")} value={v.onHand} />
                <Figure label={ta("admin.ownStore.variants.held")} value={v.held} />
                <Figure
                  label={ta("admin.ownStore.variants.available")}
                  value={v.available}
                  tone={v.isActive ? stockTone : undefined}
                />
                <Figure label={ta("admin.ownStore.variants.lowAt")} value={v.lowStockAt} />
                <div className="col-span-2 min-w-0 sm:col-span-4 lg:col-span-1">
                  <dt className="text-caption text-ink-3">
                    {ta("admin.ownStore.variants.marginLabel")}
                  </dt>
                  <dd className="text-body-sm text-ink">
                    {v.costPaise === null ? (
                      <span className="text-ink-3">
                        {ta("admin.ownStore.variants.costMissing")}
                      </span>
                    ) : (
                      <span
                        className={cn(
                          "font-medium tabular-nums",
                          (v.marginPct ?? 0) < 0 && "text-danger",
                        )}
                      >
                        {pctText(v.marginPct)}{" "}
                        <span className="font-normal text-ink-3">
                          · {ta("admin.ownStore.variants.costLine", { amount: money(v.costPaise) })}
                        </span>
                      </span>
                    )}
                  </dd>
                </div>
              </dl>

              <div className="mt-3 min-w-0">
                <p className="sr-only">{ta("admin.ownStore.variants.places")}</p>
                <ul
                  className="flex flex-wrap gap-1.5"
                  aria-label={ta("admin.ownStore.variants.places")}
                >
                  {v.byLocation.length ? (
                    v.byLocation.map((l) => (
                      <li key={l.locationId}>
                        <Chip tone={l.onHand > 0 ? "info" : "neutral"}>
                          <span className="max-w-48 truncate">{l.locationName}</span>
                          <span className="tabular-nums">{l.onHand.toLocaleString("en-IN")}</span>
                        </Chip>
                      </li>
                    ))
                  ) : (
                    <li>
                      <Chip>{ta("admin.ownStore.variants.noStock")}</Chip>
                    </li>
                  )}
                </ul>
              </div>

              {editing === v.id ? (
                <div className="mt-4 rounded-md border border-line bg-canvas p-3 sm:p-4">
                  <VariantEditor
                    productId={productId}
                    variant={v}
                    onDone={() => setEditing(null)}
                  />
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center gap-1">
                  <Link href={`/inventory/stock-in/new?variant=${v.id}`} className={linkBtn}>
                    <Truck size={16} aria-hidden />
                    {ta("admin.ownStore.variants.receive")}
                  </Link>
                  <Link href={`/inventory/adjustments?variant=${v.id}`} className={linkBtn}>
                    <ArrowsDownUp size={16} aria-hidden />
                    {ta("admin.ownStore.variants.adjust")}
                  </Link>
                  {v.isActive ? (
                    <>
                      <button
                        type="button"
                        className={linkBtn}
                        onClick={() => setEditing(v.id)}
                        aria-label={ta("admin.ownStore.variants.editLabel", { label })}
                      >
                        <PencilSimple size={16} aria-hidden />
                        {ta("admin.ownStore.variants.edit")}
                      </button>
                      {live.length > 1 ? (
                        <ConfirmDialog
                          trigger={{
                            label: ta("admin.ownStore.variants.remove"),
                            variant: "ghost",
                            size: "sm",
                            className: "text-danger",
                          }}
                          title={ta("admin.ownStore.variants.removeTitle", { label })}
                          body={ta("admin.ownStore.variants.removeBody")}
                          confirmLabel={ta("admin.ownStore.variants.remove")}
                          destructive
                          done={ta("admin.ownStore.variants.removed")}
                          onConfirm={() =>
                            clientApi.admin.ownStore.removeVariant({ variantId: v.id })
                          }
                        />
                      ) : null}
                    </>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line px-4 py-4">
        {editing === "new" ? (
          <>
            <h3 className="mb-3 text-body-sm font-semibold text-ink">
              {ta("admin.ownStore.variants.addTitle")}
            </h3>
            <VariantEditor productId={productId} onDone={() => setEditing(null)} />
          </>
        ) : variants.length < 30 ? (
          <Button type="button" variant="secondary" onClick={() => setEditing("new")}>
            <Plus size={16} aria-hidden />
            {ta("admin.ownStore.variants.add")}
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}
