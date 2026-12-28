"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash } from "@phosphor-icons/react";
import type { StockLocation, Supplier } from "@toumun/contracts";
import { Button, Field, cn, inputClass } from "@toumun/ui-web";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldHint } from "@/components/field-hint";
import { SupplierFormDialog, described } from "@/components/inventory/supplier-form";
import { VariantPicker } from "@/components/inventory/variant-picker";
import { Panel, Thumb } from "@/components/ui";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { lineFromOption, paiseFromRupees, todayIst, type ReceiptLine } from "@/lib/inventory";

type Initial = {
  id: string;
  receiptNo: string;
  supplierId: string | null;
  locationId: string;
  billNo: string;
  billDate: string;
  note: string;
  lines: ReceiptLine[];
};

type Supplierish = Pick<Supplier, "id" | "name">;

/** Record a delivery (new or a draft being changed): supplier, place, bill, items with quantity and cost. */
export function ReceiptForm({
  suppliers: initialSuppliers,
  places,
  initial,
  initialLines = [],
  initialSupplierId = null,
}: {
  suppliers: Supplierish[];
  places: StockLocation[];
  initial?: Initial;
  initialLines?: ReceiptLine[];
  initialSupplierId?: string | null;
}) {
  const router = useRouter();
  const id = useId();
  const active = places.filter((p) => p.isActive || p.id === initial?.locationId);
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  const [supplierId, setSupplierId] = useState<string>(
    initial?.supplierId ?? initialSupplierId ?? "",
  );
  const [locationId, setLocationId] = useState(
    initial?.locationId ?? active.find((p) => p.isDefault)?.id ?? active[0]?.id ?? "",
  );
  const [billNo, setBillNo] = useState(initial?.billNo ?? "");
  const [billDate, setBillDate] = useState(initial?.billDate ?? todayIst());
  const [note, setNote] = useState(initial?.note ?? "");
  const [lines, setLines] = useState<ReceiptLine[]>(initial?.lines ?? initialLines);
  const [addSupplier, setAddSupplier] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const parsed = useMemo(
    () =>
      lines.map((l) => {
        const qty = /^\d+$/.test(l.qty.trim()) ? Number(l.qty) : Number.NaN;
        const cost = paiseFromRupees(l.cost);
        return {
          qty,
          cost,
          qtyBad: !Number.isInteger(qty) || qty < 1 || qty > 100_000,
          costBad: !Number.isFinite(cost) || cost < 0,
        };
      }),
    [lines],
  );
  const units = parsed.reduce((s, p) => s + (p.qtyBad ? 0 : p.qty), 0);
  const total = parsed.reduce((s, p) => s + (p.qtyBad || p.costBad ? 0 : p.qty * p.cost), 0);
  const placeName = active.find((p) => p.id === locationId)?.name ?? "";

  const update = (i: number, patch: Partial<ReceiptLine>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  function problem(): string | null {
    if (!billDate) return ta("admin.inventory.stockIn.errDate");
    if (!lines.length) return ta("admin.inventory.stockIn.errItems");
    if (parsed.some((p) => p.qtyBad)) return ta("admin.inventory.stockIn.errQty");
    if (parsed.some((p) => p.costBad)) return ta("admin.inventory.stockIn.errCost");
    return null;
  }

  async function save(post: boolean) {
    const input = {
      supplierId: supplierId || null,
      locationId,
      billNo: billNo.trim(),
      billDate,
      note: note.trim(),
      items: lines.map((l, i) => ({
        variantId: l.variantId,
        qty: parsed[i]!.qty,
        unitCostPaise: parsed[i]!.cost,
      })),
      post,
    };
    return initial
      ? clientApi.admin.inventory.updateReceipt({ ...input, id: initial.id })
      : clientApi.admin.inventory.createReceipt(input);
  }

  function check(): boolean {
    setTried(true);
    const p = problem();
    setError(p);
    if (p) document.getElementById(`${id}-error`)?.focus();
    return !p;
  }

  async function saveDraft() {
    if (!check()) return;
    setBusy(true);
    try {
      const r = await save(false);
      toast(ta("admin.inventory.stockIn.draftSaved"), "success");
      router.push(`/inventory/stock-in/${r.id}`);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (check()) setConfirm(true);
        }}
        className="flex flex-col gap-5"
      >
        <Panel title={ta("admin.inventory.stockIn.details")}>
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              id={`${id}-sup`}
              label={ta("admin.inventory.common.supplier")}
              hint={ta("admin.inventory.stockIn.supplierHint")}
            >
              <div className="flex gap-2">
                <select
                  id={`${id}-sup`}
                  className={cn(inputClass, "min-w-0 flex-1")}
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  aria-describedby={`${id}-sup-hint`}
                >
                  <option value="">{ta("admin.inventory.common.noSupplier")}</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setAddSupplier(true)}
                  className="shrink-0"
                >
                  <Plus size={16} aria-hidden />
                  <span className="max-sm:sr-only">
                    {ta("admin.inventory.stockIn.addSupplier")}
                  </span>
                </Button>
              </div>
            </Field>
            <Field
              id={`${id}-place`}
              label={ta("admin.inventory.common.place")}
              hint={ta("admin.inventory.stockIn.placeHint")}
            >
              <select
                id={`${id}-place`}
                className={inputClass}
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                aria-describedby={`${id}-place-hint`}
              >
                {active.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.isDefault ? ` (${ta("admin.inventory.common.packing")})` : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              id={`${id}-bill`}
              label={ta("admin.inventory.stockIn.billNo")}
              hint={ta("admin.inventory.stockIn.billNoHint")}
            >
              <input
                id={`${id}-bill`}
                className={cn(inputClass, "num")}
                value={billNo}
                onChange={(e) => setBillNo(e.target.value)}
                maxLength={40}
                autoComplete="off"
                aria-describedby={`${id}-bill-hint`}
              />
            </Field>
            <Field
              id={`${id}-date`}
              label={ta("admin.inventory.stockIn.billDate")}
              error={tried && !billDate ? ta("admin.inventory.stockIn.errDate") : undefined}
            >
              <input
                id={`${id}-date`}
                type="date"
                className={cn(inputClass, "num")}
                value={billDate}
                max={todayIst()}
                onChange={(e) => setBillDate(e.target.value)}
                required
                aria-invalid={tried && !billDate ? true : undefined}
                aria-describedby={described(`${id}-date`, false, tried && !billDate ? "x" : null)}
              />
            </Field>
            <Field
              id={`${id}-note`}
              label={ta("admin.inventory.common.note")}
              hint={ta("admin.inventory.common.noteHint")}
              className="md:col-span-2"
            >
              <textarea
                id={`${id}-note`}
                className={cn(inputClass, "h-auto min-h-16 py-2.5")}
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                aria-describedby={`${id}-note-hint`}
              />
            </Field>
          </div>
        </Panel>

        <Panel title={ta("admin.inventory.stockIn.itemsTitle")}>
          <div className="flex flex-col gap-4">
            <VariantPicker
              taken={lines.map((l) => l.variantId)}
              onPick={(v) => {
                setLines((ls) => [...ls, lineFromOption(v)]);
                // Straight to its quantity, so a bill can be typed in without the mouse.
                requestAnimationFrame(() =>
                  document.getElementById(`${id}-q-${v.variantId}`)?.focus(),
                );
              }}
            />
            <FieldHint>{ta("admin.inventory.stockIn.itemsHint")}</FieldHint>
            {lines.length ? (
              <ul className="divide-y divide-line rounded-sm border border-line">
                {lines.map((l, i) => {
                  const p = parsed[i]!;
                  const name = `${l.title}, ${l.variantLabel}`;
                  const qtyErr = tried && p.qtyBad;
                  const costErr = tried && p.costBad;
                  return (
                    <li
                      key={l.variantId}
                      className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-3 p-3 md:grid-cols-[minmax(0,1fr)_7rem_9rem_8rem_auto] md:items-center"
                    >
                      <div className="flex min-w-0 items-center gap-3 max-md:col-span-1">
                        <Thumb imageKey={l.imageKey} />
                        <div className="min-w-0">
                          <p className="line-clamp-2 font-medium text-ink">{l.title}</p>
                          <p className="truncate text-caption text-ink-3">
                            {l.variantLabel} · {l.sku}
                          </p>
                          {l.currentCostPaise !== null ? (
                            <p className="text-caption text-ink-3">
                              {ta("admin.inventory.stockIn.currentCost", {
                                cost: money(l.currentCostPaise),
                              })}
                            </p>
                          ) : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                        className="grid size-11 place-items-center rounded-sm text-ink-3 hover:bg-sunken hover:text-danger md:order-last"
                        aria-label={ta("admin.inventory.common.removeItem", { name })}
                      >
                        <Trash size={18} aria-hidden />
                      </button>
                      <div className="col-span-2 grid grid-cols-[6rem_minmax(0,1fr)] gap-3 md:contents">
                        <label className="flex flex-col gap-1">
                          <span className="text-caption text-ink-3">
                            {ta("admin.inventory.common.qty")}
                          </span>
                          <input
                            id={`${id}-q-${l.variantId}`}
                            className={cn(inputClass, "num text-right")}
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={l.qty}
                            onChange={(e) => update(i, { qty: e.target.value.replace(/\D/g, "") })}
                            aria-label={`${ta("admin.inventory.common.qty")}, ${name}`}
                            aria-invalid={qtyErr ? true : undefined}
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-caption text-ink-3">
                            {ta("admin.inventory.common.unitCost")}
                          </span>
                          <span className="flex">
                            <span className="grid h-11 place-items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-ink-2">
                              ₹
                            </span>
                            <input
                              className={cn(inputClass, "num min-w-0 rounded-l-none text-right")}
                              inputMode="decimal"
                              value={l.cost}
                              onChange={(e) => update(i, { cost: e.target.value })}
                              aria-label={`${ta("admin.inventory.common.unitCost")}, ${name}`}
                              aria-invalid={costErr ? true : undefined}
                            />
                          </span>
                        </label>
                      </div>
                      <p className="col-span-2 flex items-center justify-between text-body-sm md:col-span-1 md:block md:text-right">
                        <span className="text-caption text-ink-3 md:block">
                          {ta("admin.inventory.common.lineTotal")}
                        </span>
                        <span className="num font-semibold text-ink">
                          {p.qtyBad || p.costBad ? "—" : money(p.qty * p.cost)}
                        </span>
                      </p>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-sm border border-dashed border-line px-4 py-8 text-center text-body-sm text-ink-3">
                {ta("admin.inventory.stockIn.noItems")}
              </p>
            )}
            {lines.length ? (
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3">
                <span className="text-body-sm text-ink-2">
                  {ta("admin.inventory.stockIn.totalUnits", { count: units })}
                </span>
                <span className="text-body-lg font-semibold text-ink">
                  {ta("admin.inventory.common.total")} <span className="num">{money(total)}</span>
                </span>
              </div>
            ) : null}
          </div>
        </Panel>

        <div
          id={`${id}-error`}
          tabIndex={-1}
          role="alert"
          className={cn("rounded-sm text-body-sm text-danger outline-none", !error && "sr-only")}
        >
          {error}
        </div>

        <div className="backdrop-blur sticky bottom-0 z-10 -mx-4 flex flex-col-reverse gap-2 border-t border-line bg-surface/95 px-4 py-3 sm:flex-row sm:justify-end md:mx-0 md:rounded-md md:border md:px-4">
          <Button
            type="button"
            variant="secondary"
            onClick={saveDraft}
            loading={busy}
            disabled={busy}
          >
            {ta("admin.inventory.stockIn.saveDraft")}
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {ta("admin.inventory.stockIn.receive")}
          </Button>
        </div>
      </form>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={ta("admin.inventory.stockIn.receiveConfirmTitle", { units })}
        body={ta("admin.inventory.stockIn.receiveConfirmBody", { place: placeName })}
        confirmLabel={ta("admin.inventory.stockIn.receive")}
        done={ta("admin.inventory.stockIn.received", { units })}
        onConfirm={async () => {
          const r = await save(true);
          router.push(`/inventory/stock-in/${r.id}`);
        }}
      />
      <SupplierFormDialog
        open={addSupplier}
        onClose={() => setAddSupplier(false)}
        onSaved={(s) => {
          setSuppliers((list) =>
            [...list, { id: s.id, name: s.name }].sort((a, b) => a.name.localeCompare(b.name)),
          );
          setSupplierId(s.id);
        }}
      />
    </>
  );
}
