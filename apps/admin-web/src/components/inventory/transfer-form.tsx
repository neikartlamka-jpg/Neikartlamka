"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Trash } from "@phosphor-icons/react";
import type { StockLocation, StockVariantOption } from "@toumun/contracts";
import { Button, Field, cn, inputClass } from "@toumun/ui-web";
import { VariantPicker } from "@/components/inventory/variant-picker";
import { Panel, Thumb } from "@/components/ui";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";

type Line = { v: StockVariantOption; qty: string };

/** New transfer: from, to, items with quantity (checked against what the sending place holds), note. */
export function TransferForm({
  places,
  preset = [],
}: {
  places: StockLocation[];
  preset?: StockVariantOption[];
}) {
  const router = useRouter();
  const id = useId();
  const active = places.filter((p) => p.isActive);
  const [from, setFrom] = useState(active.find((p) => p.isDefault)?.id ?? active[0]?.id ?? "");
  const [to, setTo] = useState(active.find((p) => p.id !== from)?.id ?? "");
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>(preset.map((v) => ({ v, qty: "" })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const fromName = active.find((p) => p.id === from)?.name ?? "";
  const at = (v: StockVariantOption) =>
    v.byLocation.find((l) => l.locationId === from)?.onHand ?? 0;
  const lineError = (l: Line): string | null => {
    const n = /^\d+$/.test(l.qty) ? Number(l.qty) : 0;
    if (n < 1) return ta("admin.inventory.stockIn.errQty");
    if (n > at(l.v))
      return ta("admin.inventory.transfers.tooMany", { count: at(l.v), place: fromName });
    return null;
  };

  async function submit() {
    setTried(true);
    const problem =
      from === to
        ? ta("admin.inventory.transfers.samePlace")
        : !lines.length
          ? ta("admin.inventory.stockIn.errItems")
          : (lines.map(lineError).find(Boolean) ?? null);
    setError(problem);
    if (problem) {
      document.getElementById(`${id}-error`)?.focus();
      return;
    }
    setBusy(true);
    try {
      const t = await clientApi.admin.inventory.createTransfer({
        fromLocationId: from,
        toLocationId: to,
        note: note.trim(),
        items: lines.map((l) => ({ variantId: l.v.variantId, qty: Number(l.qty) })),
      });
      toast(ta("admin.inventory.transfers.created"), "success");
      router.push(`/inventory/transfers/${t.id}`);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Panel>
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:items-start">
          <Field id={`${id}-from`} label={ta("admin.inventory.transfers.from")}>
            <select
              id={`${id}-from`}
              className={inputClass}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            >
              {active.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <ArrowRight
            size={20}
            aria-hidden
            className="mx-auto hidden text-ink-3 md:mt-10 md:block"
          />
          <Field
            id={`${id}-to`}
            label={ta("admin.inventory.transfers.to")}
            error={tried && from === to ? ta("admin.inventory.transfers.samePlace") : undefined}
          >
            <select
              id={`${id}-to`}
              className={inputClass}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              aria-invalid={tried && from === to ? true : undefined}
            >
              {active.map((p) => (
                <option key={p.id} value={p.id} disabled={p.id === from}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id={`${id}-note`}
            label={ta("admin.inventory.common.note")}
            hint={ta("admin.inventory.common.noteHint")}
            className="md:col-span-3"
          >
            <input
              id={`${id}-note`}
              className={inputClass}
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              aria-describedby={`${id}-note-hint`}
            />
          </Field>
        </div>
      </Panel>

      <Panel title={ta("admin.inventory.transfers.itemsTitle")}>
        <div className="flex flex-col gap-4">
          <VariantPicker
            taken={lines.map((l) => l.v.variantId)}
            placeLabel={fromName ? { id: from, name: fromName } : undefined}
            onPick={(v) => setLines((ls) => [...ls, { v, qty: "" }])}
          />
          {lines.length ? (
            <ul className="divide-y divide-line rounded-sm border border-line">
              {lines.map((l, i) => {
                const name = `${l.v.title}, ${l.v.variantLabel}`;
                const err = tried ? lineError(l) : null;
                return (
                  <li
                    key={l.v.variantId}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_7rem_auto]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <Thumb imageKey={l.v.imageKey} />
                      <div className="min-w-0">
                        <p className="line-clamp-2 font-medium text-ink">{l.v.title}</p>
                        <p className="truncate text-caption text-ink-3">
                          {l.v.variantLabel} · {l.v.sku}
                        </p>
                        <p className={cn("text-caption", err ? "text-danger" : "text-ink-2")}>
                          {err ??
                            ta("admin.inventory.transfers.availableAt", {
                              count: at(l.v),
                              place: fromName,
                            })}
                        </p>
                      </div>
                    </div>
                    <input
                      className={cn(
                        inputClass,
                        "num text-right max-sm:col-start-1 max-sm:row-start-2 max-sm:w-28",
                      )}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={l.qty}
                      onChange={(e) =>
                        setLines((ls) =>
                          ls.map((x, j) =>
                            j === i
                              ? { ...x, qty: e.target.value.replace(/\D/g, "").slice(0, 6) }
                              : x,
                          ),
                        )
                      }
                      aria-label={`${ta("admin.inventory.common.qty")}, ${name}`}
                      aria-invalid={err ? true : undefined}
                    />
                    <button
                      type="button"
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                      className="grid size-11 place-items-center rounded-sm text-ink-3 hover:bg-sunken hover:text-danger max-sm:col-start-2 max-sm:row-start-1"
                      aria-label={ta("admin.inventory.common.removeItem", { name })}
                    >
                      <Trash size={18} aria-hidden />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-sm border border-dashed border-line px-4 py-8 text-center text-body-sm text-ink-3">
              {ta("admin.inventory.transfers.noItems")}
            </p>
          )}
        </div>
      </Panel>

      <div
        id={`${id}-error`}
        tabIndex={-1}
        role="alert"
        className={cn("text-body-sm text-danger outline-none", !error && "sr-only")}
      >
        {error}
      </div>
      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabled={busy}
          className="max-sm:w-full"
        >
          {ta("admin.inventory.transfers.create")}
        </Button>
      </div>
    </form>
  );
}
