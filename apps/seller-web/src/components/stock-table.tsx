"use client";

import { useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import type { StockRow } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { Chip } from "@/components/hub";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ts } from "@toumun/i18n/seller";

/** Every variant on one screen; change counts in place and save them together. */
export function StockTable({ rows }: { rows: StockRow[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = Object.entries(draft).filter(([id, v]) => {
    const r = rows.find((x) => x.variantId === id);
    return r && v !== "" && Number(v) !== r.onHand;
  });

  async function save() {
    for (const [id, v] of changed) {
      const r = rows.find((x) => x.variantId === id)!;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0)
        return setMsg({ ok: false, text: ts("seller.stock.wholeNumber", { title: r.productTitle }) });
      if (n < r.reserved)
        return setMsg({
          ok: false,
          text: ts("seller.stock.belowReserved", { title: r.productTitle, reserved: r.reserved }),
        });
    }
    setBusy(true);
    setMsg(null);
    try {
      for (const [id, v] of changed)
        await clientApi.stock.update({ variantId: id, onHand: Number(v) });
      setDraft({});
      setMsg({
        ok: true,
        text: ts("seller.stock.saved", { count: changed.length }),
      });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  }

  const cols =
    "md:grid md:grid-cols-[minmax(0,1fr)_8rem_6rem_6rem_8rem] md:items-center md:gap-x-4";
  return (
    <div>
      <div
        aria-hidden="true"
        className={cn(
          "hidden h-10 border-b border-line bg-canvas px-4 text-caption font-medium text-ink-2",
          cols,
        )}
      >
        <span className="pl-14">{ts("seller.stock.colItem")}</span>
        <span>{ts("seller.products.status")}</span>
        <span className="text-right">{ts("seller.stock.inOrders")}</span>
        <span className="text-right">{ts("seller.stock.freeToSell")}</span>
        <span className="text-right">{ts("seller.stock.inStock")}</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const dirty = draft[r.variantId] !== undefined && Number(draft[r.variantId]) !== r.onHand;
          return (
            <li
              key={r.variantId}
              className={cn(
                "flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5",
                cols,
                dirty && "bg-navy-subtle/50",
              )}
            >
              <div className="flex min-w-0 flex-1 basis-full items-center gap-3 md:basis-auto">
                <span className="relative size-11 shrink-0 overflow-hidden rounded-xs border border-line bg-sunken">
                  {r.imageKey ? (
                    <Image src={r.imageKey} alt="" fill sizes="44px" className="object-cover" />
                  ) : null}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-body-sm font-medium text-ink">{r.productTitle}</p>
                  <p className="truncate text-caption text-ink-3">
                    {ts("seller.stock.variantSku", { variant: r.variantLabel, sku: r.sku })}
                  </p>
                </div>
              </div>
              <div className="md:pl-0">
                {r.available <= 0 ? (
                  <Chip tone="danger">{ts("seller.stock.outOfStock")}</Chip>
                ) : r.available <= r.lowStockAt ? (
                  <Chip tone="warning">{ts("seller.stock.runningLow")}</Chip>
                ) : (
                  <Chip tone="success">{ts("seller.stock.inStock")}</Chip>
                )}
              </div>
              <p className="text-caption text-ink-2 tabular-nums md:text-right md:text-body-sm">
                <span className="md:hidden">{ts("seller.stock.inOrders")} </span>
                {r.reserved}
              </p>
              <p className="text-caption text-ink-2 tabular-nums md:text-right md:text-body-sm md:font-semibold md:text-ink">
                <span className="md:hidden">{ts("seller.stock.free")} </span>
                {r.available}
              </p>
              <label className="ml-auto flex items-center gap-2 text-caption text-ink-2 md:ml-0 md:justify-end">
                <span className="sr-only">{ts("seller.stock.inStock")}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={r.reserved}
                  max={100000}
                  value={draft[r.variantId] ?? String(r.onHand)}
                  onChange={(e) => setDraft((d) => ({ ...d, [r.variantId]: e.target.value }))}
                  aria-label={ts("seller.stock.inStockFor", { title: r.productTitle, variant: r.variantLabel })}
                  className={cn(
                    inputClass,
                    "h-10 w-20 text-right tabular-nums md:w-24",
                    dirty && "border-navy outline-1 outline-navy",
                  )}
                />
              </label>
            </li>
          );
        })}
      </ul>
      <div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] flex flex-wrap items-center gap-3 border-t border-line bg-surface px-4 py-3 lg:bottom-0">
        <Button loading={busy} disabled={changed.length === 0} onClick={save}>
          {changed.length
            ? ts("seller.stock.saveCount", { count: changed.length })
            : ts("seller.common.saveChanges")}
        </Button>
        {changed.length ? (
          <Button variant="ghost" onClick={() => setDraft({})} disabled={busy}>
            {ts("seller.common.undo")}
          </Button>
        ) : (
          <span className="text-caption text-ink-3">
            {ts("seller.stock.saveHint")}
          </span>
        )}
        <p
          aria-live="polite"
          className={cn("text-body-sm", msg?.ok ? "text-success" : "text-danger")}
        >
          {msg?.text}
        </p>
      </div>
    </div>
  );
}
