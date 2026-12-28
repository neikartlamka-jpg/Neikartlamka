"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle } from "@phosphor-icons/react";
import type { SellerProduct } from "@toumun/contracts";
import { Button, cn } from "@toumun/ui-web";
import { ProductRow } from "@/components/product-row";
import { clientApi, errorMessage } from "@/lib/client-api";
import { PRODUCT_COLS } from "@/lib/menu";
import { ts } from "@toumun/i18n/seller";

const canToggle = (p: SellerProduct) => p.status === "active" || p.status === "archived";

/**
 * The product list with bulk hide/show (SW1): tick products, then "Hide selected" or "Show selected", and confirm
 * the count. Only live and hidden products can be ticked; drafts and products waiting for review can't change.
 */
export function ProductList({ products }: { products: SellerProduct[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState<"hide" | "show" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const toggleable = products.filter(canToggle);
  // Products that left the list (search, refresh) are no longer selected.
  const chosen = products.filter((p) => picked.has(p.id) && canToggle(p));
  const toHide = chosen.filter((p) => p.status === "active");
  const toShow = chosen.filter((p) => p.status === "archived");
  const allPicked = toggleable.length > 0 && chosen.length === toggleable.length;

  const select = (id: string, on: boolean) => {
    setDone(null);
    setConfirm(null);
    setPicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const selectAll = (on: boolean) => {
    setDone(null);
    setConfirm(null);
    setPicked(on ? new Set(toggleable.map((p) => p.id)) : new Set());
  };

  async function apply(action: "hide" | "show") {
    const ids = (action === "hide" ? toHide : toShow).map((p) => p.id);
    if (!ids.length) return;
    setBusy(true);
    setError(null);
    try {
      const r = await clientApi.seller.setProductsVisible({
        productIds: ids,
        visible: action === "show",
      });
      setPicked(new Set());
      setConfirm(null);
      const main = ts(action === "hide" ? "seller.products.bulkHidden" : "seller.products.bulkShown", {
        count: r.changed,
      });
      setDone(
        r.skipped ? `${main} ${ts("seller.products.bulkSkipped", { count: r.skipped })}` : main,
      );
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div
        className={cn(
          "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-2 transition-colors duration-150",
          chosen.length ? "bg-navy-subtle/50" : "bg-surface",
        )}
      >
        <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
          <input
            type="checkbox"
            checked={allPicked}
            disabled={!toggleable.length}
            onChange={(e) => selectAll(e.target.checked)}
            className="size-4 accent-navy"
          />
          {chosen.length
            ? ts("seller.products.selectedCount", { count: chosen.length })
            : ts("seller.products.selectAll")}
        </label>
        {chosen.length && !confirm ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={!toHide.length}
              onClick={() => setConfirm("hide")}
            >
              {ts("seller.products.hideSelected", { count: toHide.length })}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!toShow.length}
              onClick={() => setConfirm("show")}
            >
              {ts("seller.products.showSelected", { count: toShow.length })}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => selectAll(false)}>
              {ts("seller.common.clear")}
            </Button>
          </div>
        ) : null}
        {confirm ? (
          <div
            role="group"
            aria-label={ts("seller.common.confirm")}
            className="flex flex-wrap items-center gap-2 text-body-sm text-ink"
          >
            <span>
              {confirm === "hide"
                ? ts("seller.products.confirmHide", { count: toHide.length })
                : ts("seller.products.confirmShow", { count: toShow.length })}
            </span>
            <Button size="sm" loading={busy} onClick={() => void apply(confirm)}>
              {confirm === "hide"
                ? ts("seller.products.yesHide", { count: toHide.length })
                : ts("seller.products.yesShow", { count: toShow.length })}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>
              {ts("seller.common.cancel")}
            </Button>
          </div>
        ) : null}
      </div>
      <p aria-live="polite" className={cn(done ? "border-t border-line px-4 py-2.5" : "sr-only")}>
        {done ? (
          <span className="flex items-center gap-2 text-body-sm text-success">
            <CheckCircle size={18} weight="fill" aria-hidden />
            {done}
          </span>
        ) : null}
      </p>
      {error ? (
        <p role="alert" className="border-t border-line px-4 py-2.5 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div
        aria-hidden="true"
        className={cn(
          "hidden h-10 border-y border-line bg-canvas px-4 text-caption font-medium text-ink-2",
          PRODUCT_COLS,
        )}
      >
        <span className="pl-[5.5rem]">{ts("seller.products.colProduct")}</span>
        <span>{ts("seller.products.status")}</span>
        <span className="text-right">{ts("seller.products.colPrice")}</span>
        <span className="text-right">{ts("seller.products.colStock")}</span>
        <span className="text-right">{ts("seller.products.colSold")}</span>
        <span className="text-right">{ts("seller.products.colActions")}</span>
      </div>
      <ul className="divide-y divide-line border-t border-line xl:border-t-0">
        {products.map((p) => (
          <li key={p.id}>
            <ProductRow
              product={p}
              selected={picked.has(p.id)}
              onSelect={(on) => select(p.id, on)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
