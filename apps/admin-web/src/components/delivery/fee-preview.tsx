"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useState } from "react";
import { Plus, X } from "@phosphor-icons/react";
import type { DeliveryLocality, FeePreview as FeePreviewResult } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { rupeesToPaise } from "./shared";

type Option = { id: string; name: string };
type Line = { key: number; storeId: string; subtotal: string };

const SOURCE: Record<FeePreviewResult["shops"][number]["source"], Parameters<typeof ta>[0]> = {
  store: "admin.delivery.fees.source.store",
  zone: "admin.delivery.fees.source.zone",
  platform: "admin.delivery.fees.source.platform",
  shop: "admin.delivery.fees.source.shop",
};

/**
 * "What would a customer pay right now?" A sample cart (up to 5 shops) and a place in town; recalculated as you type
 * with the same rules the checkout uses (rules starting later are not applied yet).
 */
export function FeePreview({
  stores,
  localities,
  version,
}: {
  stores: Option[];
  localities: DeliveryLocality[];
  /** Changes whenever a rule changes, so the preview recalculates after a save. */
  version: string;
}) {
  const id = useId();
  const [lines, setLines] = useState<Line[]>(() => [
    { key: 1, storeId: stores[0]?.id ?? "", subtotal: "300" },
  ]);
  const [localityId, setLocalityId] = useState(
    localities.find((l) => l.isExpress)?.id ?? localities[0]?.id ?? "",
  );
  const [result, setResult] = useState<FeePreviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const shops = lines
    .map((l) => ({ storeId: l.storeId, subtotalPaise: rupeesToPaise(l.subtotal || "0") }))
    .filter((s) => s.storeId && Number.isFinite(s.subtotalPaise) && s.subtotalPaise >= 0);
  const query = JSON.stringify({ shops, localityId, version });
  useEffect(() => {
    if (!shops.length) return;
    let live = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await clientApi.admin.delivery.feePreview({
          shops,
          ...(localityId ? { localityId } : {}),
        });
        if (live) {
          setResult(r);
          setError(null);
        }
      } catch (e) {
        if (live) setError(errorMessage(e));
      } finally {
        if (live) setLoading(false);
      }
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // `query` captures the shops, the locality and the rules version.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  if (!stores.length)
    return (
      <p className="px-4 py-3 text-body-sm text-ink-3">
        {ta("admin.delivery.fees.previewNoShops")}
      </p>
    );

  return (
    <div className="grid gap-4 px-4 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-loc`} className="text-body-sm font-medium">
            {ta("admin.delivery.fees.previewWhere")}
          </label>
          <select
            id={`${id}-loc`}
            value={localityId}
            onChange={(e) => setLocalityId(e.target.value)}
            className={inputClass}
          >
            {localities.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} · {l.pincode}
                {l.isExpress ? ` · ${ta("admin.delivery.fees.inTown")}` : ""}
              </option>
            ))}
          </select>
        </div>
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1.5 text-body-sm font-medium">
            {ta("admin.delivery.fees.previewCart")}
          </legend>
          {lines.map((l, i) => (
            <div key={l.key} className="flex min-w-0 items-center gap-2">
              <label htmlFor={`${id}-s${l.key}`} className="sr-only">
                {ta("admin.delivery.fees.previewShopN", { n: i + 1 })}
              </label>
              <select
                id={`${id}-s${l.key}`}
                value={l.storeId}
                onChange={(e) =>
                  setLines(
                    lines.map((x) => (x.key === l.key ? { ...x, storeId: e.target.value } : x)),
                  )
                }
                className={cn(inputClass, "min-w-0 flex-1")}
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="flex w-32 shrink-0">
                <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-2.5 text-body-sm text-ink-2">
                  ₹
                </span>
                <label htmlFor={`${id}-a${l.key}`} className="sr-only">
                  {ta("admin.delivery.fees.previewSubtotalN", { n: i + 1 })}
                </label>
                <input
                  id={`${id}-a${l.key}`}
                  inputMode="decimal"
                  value={l.subtotal}
                  onChange={(e) =>
                    setLines(
                      lines.map((x) => (x.key === l.key ? { ...x, subtotal: e.target.value } : x)),
                    )
                  }
                  className={cn(inputClass, "num min-w-0 rounded-l-none px-2")}
                />
              </div>
              {lines.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setLines(lines.filter((x) => x.key !== l.key))}
                  aria-label={ta("admin.delivery.fees.previewRemove", { n: i + 1 })}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-3 hover:bg-sunken hover:text-ink"
                >
                  <X size={16} aria-hidden />
                </button>
              ) : null}
            </div>
          ))}
          {lines.length < 5 ? (
            <div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setLines([
                    ...lines,
                    {
                      key: Math.max(...lines.map((l) => l.key)) + 1,
                      storeId:
                        stores.find((s) => !lines.some((l) => l.storeId === s.id))?.id ??
                        stores[0]!.id,
                      subtotal: "200",
                    },
                  ])
                }
              >
                <Plus size={16} aria-hidden /> {ta("admin.delivery.fees.previewAddShop")}
              </Button>
            </div>
          ) : null}
        </fieldset>
      </div>
      <div
        className={cn("bg-head min-w-0 rounded-md border border-line", loading && "opacity-70")}
        aria-live="polite"
        aria-busy={loading || undefined}
        data-testid="fee-preview"
      >
        <p className="border-b border-line px-4 py-2.5 text-caption font-medium text-ink-3">
          {result
            ? ta("admin.delivery.fees.previewFor", { place: result.pointLabel })
            : ta("admin.delivery.fees.previewTitle")}
        </p>
        {error ? (
          <p role="alert" className="px-4 py-3 text-body-sm text-danger">
            {error}
          </p>
        ) : result && shops.length ? (
          <>
            <ul className="divide-y divide-line">
              {result.shops.map((s, i) => (
                <li key={`${s.storeId}-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-sm font-medium">{s.storeName}</p>
                    <p className="text-caption text-ink-3">
                      {ta(SOURCE[s.source])}
                      {s.distanceKm !== null
                        ? ` · ${ta("admin.delivery.fees.distance", { km: s.distanceKm })}`
                        : ""}
                      {s.chargedPaise === 0 && s.feePaise > 0 && s.freeAbovePaise !== null
                        ? ` · ${ta("admin.delivery.fees.freeApplied", { amount: money(s.freeAbovePaise) })}`
                        : ""}
                    </p>
                  </div>
                  <p className="num shrink-0 text-body-sm font-medium">
                    {s.chargedPaise ? money(s.chargedPaise) : ta("admin.delivery.free")}
                  </p>
                </li>
              ))}
            </ul>
            <p className="flex items-center justify-between border-t border-line px-4 py-3 text-body-sm font-semibold">
              <span>{ta("admin.delivery.fees.previewTotal")}</span>
              <span className="num" data-testid="fee-preview-total">
                {result.totalPaise ? money(result.totalPaise) : ta("admin.delivery.free")}
              </span>
            </p>
          </>
        ) : (
          <p className="px-4 py-3 text-body-sm text-ink-3">
            {ta("admin.delivery.fees.previewEmpty")}
          </p>
        )}
      </div>
    </div>
  );
}
