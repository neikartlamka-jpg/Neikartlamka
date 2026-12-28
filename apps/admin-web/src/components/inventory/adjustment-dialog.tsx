"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Plus } from "@phosphor-icons/react";
import {
  ADJUSTMENT_KINDS,
  type AdjustmentKind,
  type StockLocation,
  type StockVariantOption,
} from "@toumun/contracts";
import { Button, Field, cn, inputClass } from "@toumun/ui-web";
import { FormDialog } from "@/components/inventory/form-dialog";
import { described } from "@/components/inventory/supplier-form";
import { VariantPicker } from "@/components/inventory/variant-picker";
import { Thumb } from "@/components/ui";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";

const TAKES: AdjustmentKind[] = ["damaged", "expired", "lost"];

/**
 * "New adjustment": damaged / expired / lost / found / counted, for one item at one place, with a reason.
 * Shows the figure now and what it will be after. Opens by itself when the page was reached with ?new=1.
 */
export function AdjustmentButton({
  places,
  preset,
  openOnLoad = false,
}: {
  places: StockLocation[];
  preset?: StockVariantOption;
  openOnLoad?: boolean;
}) {
  const router = useRouter();
  const path = usePathname();
  const id = useId();
  const active = places.filter((p) => p.isActive);
  const packing = active.find((p) => p.isDefault)?.id ?? active[0]?.id ?? "";
  const [open, setOpen] = useState(openOnLoad);
  const [item, setItem] = useState<StockVariantOption | undefined>(preset);
  const [locationId, setLocationId] = useState(() => placeFor(preset, packing));
  const [kind, setKind] = useState<AdjustmentKind>("damaged");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errs, setErrs] = useState<{ item?: string; qty?: string; reason?: string }>({});

  const now = item?.byLocation.find((l) => l.locationId === locationId)?.onHand ?? 0;
  const n = /^\d+$/.test(qty) ? Number(qty) : null;
  const after = n === null ? null : kind === "count" ? n : TAKES.includes(kind) ? now - n : now + n;
  const placeName = active.find((p) => p.id === locationId)?.name ?? "";

  function close() {
    setOpen(false);
    // Drop ?new / ?variant so a refresh doesn't open the dialog again.
    if (openOnLoad) router.replace(path, { scroll: false });
  }

  function reset() {
    setItem(undefined);
    setLocationId(packing);
    setKind("damaged");
    setQty("");
    setReason("");
    setError(null);
    setErrs({});
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    const next: typeof errs = {};
    if (!item) next.item = ta("admin.inventory.adjust.chooseItem");
    if (n === null || (kind !== "count" && n < 1)) next.qty = ta("admin.inventory.stockIn.errQty");
    else if (TAKES.includes(kind) && n > now)
      next.qty = ta("admin.inventory.adjust.tooMany", { count: now });
    else if (kind === "count" && n === now) next.qty = ta("admin.inventory.adjust.noChange");
    if (reason.trim().length < 3) next.reason = ta("admin.common.reasonTooShort");
    setErrs(next);
    if (Object.keys(next).length) {
      const sel = next.item
        ? `#${CSS.escape(`${id}-pick`)} input`
        : `#${CSS.escape(next.qty ? `${id}-qty` : `${id}-reason`)}`;
      e.currentTarget.querySelector<HTMLElement>(sel)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.inventory.adjust({
        variantId: item!.variantId,
        locationId,
        kind,
        qty: n!,
        reason: reason.trim(),
      });
      toast(ta("admin.inventory.adjust.saved"), "success");
      reset();
      close();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="primary"
        onClick={() => {
          setOpen(true);
        }}
      >
        <Plus size={18} aria-hidden />
        {ta("admin.inventory.adjust.new")}
      </Button>
      <FormDialog
        open={open}
        onClose={close}
        title={ta("admin.inventory.adjust.new")}
        description={ta("admin.inventory.adjust.dialogDesc")}
        submitLabel={ta("admin.inventory.adjust.save")}
        busy={busy}
        error={error}
        onSubmit={submit}
        wide
      >
        <div className="flex flex-col gap-5">
          {item ? (
            <div className="flex items-center gap-3 rounded-sm border border-line p-3">
              <Thumb imageKey={item.imageKey} size={48} />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 font-medium text-ink">{item.title}</p>
                <p className="truncate text-caption text-ink-3">
                  {item.variantLabel} · {item.sku}
                </p>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setItem(undefined)}>
                {ta("admin.inventory.common.change")}
              </Button>
            </div>
          ) : (
            <div id={`${id}-pick`}>
              <VariantPicker
                label={ta("admin.inventory.common.item")}
                placeLabel={placeName ? { id: locationId, name: placeName } : undefined}
                onPick={(v) => {
                  setItem(v);
                  setLocationId(placeFor(v, locationId || packing));
                  setErrs((o) => ({ ...o, item: undefined }));
                }}
              />
              {errs.item ? (
                <p className="mt-1 text-body-sm text-danger" role="alert">
                  {errs.item}
                </p>
              ) : null}
            </div>
          )}

          {active.length > 1 ? (
            <Field id={`${id}-place`} label={ta("admin.inventory.common.place")}>
              <select
                id={`${id}-place`}
                className={inputClass}
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
              >
                {active.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {item
                      ? ` (${item.byLocation.find((l) => l.locationId === p.id)?.onHand ?? 0})`
                      : ""}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          <fieldset>
            <legend className="mb-2 text-body-sm font-medium text-ink">
              {ta("admin.inventory.adjust.kindLabel")}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {ADJUSTMENT_KINDS.map((k) => (
                <label
                  key={k}
                  className={cn(
                    "grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 rounded-sm border p-3 transition-colors",
                    kind === k ? "border-navy bg-navy-subtle" : "border-line hover:border-control",
                  )}
                >
                  <input
                    type="radio"
                    name="kind"
                    value={k}
                    checked={kind === k}
                    onChange={() => setKind(k)}
                    className="row-span-2 mt-0.5 size-[1.125rem] accent-navy"
                    aria-describedby={`${id}-k-${k}`}
                  />
                  <span className="block text-body-sm font-semibold text-ink">
                    {ta(`admin.inventory.adjust.kind.${k}`)}
                  </span>
                  <span id={`${id}-k-${k}`} className="block text-caption text-ink-3">
                    {ta(`admin.inventory.adjust.kindHint.${k}`)}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-start">
            <Field
              id={`${id}-qty`}
              label={
                kind === "count"
                  ? ta("admin.inventory.adjust.qtyCount")
                  : ta("admin.inventory.adjust.qtyTake")
              }
              error={errs.qty}
            >
              <input
                id={`${id}-qty`}
                className={cn(inputClass, "num text-right")}
                inputMode="numeric"
                pattern="[0-9]*"
                value={qty}
                onChange={(e) => setQty(e.target.value.replace(/\D/g, "").slice(0, 6))}
                aria-invalid={errs.qty ? true : undefined}
                aria-describedby={described(`${id}-qty`, false, errs.qty)}
              />
            </Field>
            <dl
              className="grid grid-cols-2 gap-3 rounded-sm bg-sunken p-3 sm:mt-6.5"
              aria-live="polite"
            >
              <div>
                <dt className="text-caption text-ink-3">
                  {ta("admin.inventory.adjust.now", { place: placeName })}
                </dt>
                <dd className="num text-body-lg font-semibold text-ink">{item ? now : "—"}</dd>
              </div>
              <div>
                <dt className="text-caption text-ink-3">{ta("admin.inventory.adjust.after")}</dt>
                <dd
                  className={cn(
                    "num text-body-lg font-semibold",
                    after !== null && after < 0 ? "text-danger" : "text-ink",
                  )}
                >
                  {item && after !== null ? after : "—"}
                </dd>
              </div>
            </dl>
          </div>

          <Field
            id={`${id}-reason`}
            label={ta("admin.inventory.common.reasonLabel")}
            hint={ta("admin.inventory.common.reasonHint")}
            error={errs.reason}
          >
            <textarea
              id={`${id}-reason`}
              className={cn(inputClass, "h-auto min-h-20 py-2.5")}
              rows={2}
              maxLength={300}
              value={reason}
              placeholder={ta("admin.inventory.adjust.reasonPlaceholder")}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={errs.reason ? true : undefined}
              aria-describedby={described(`${id}-reason`, true, errs.reason)}
            />
          </Field>
        </div>
      </FormDialog>
    </>
  );
}

/** Start at the place that has the item (packing place first), so "Now" isn't 0 by surprise. */
function placeFor(v: StockVariantOption | undefined, fallback: string): string {
  if (!v) return fallback;
  if (v.byLocation.some((l) => l.locationId === fallback && l.onHand > 0)) return fallback;
  return [...v.byLocation].sort((a, b) => b.onHand - a.onHand)[0]?.locationId ?? fallback;
}
