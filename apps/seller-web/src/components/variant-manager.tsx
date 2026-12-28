"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "@phosphor-icons/react";
import type { ProductForEdit } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { Chip } from "@/components/hub";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { ts } from "@toumun/i18n/seller";

type Variant = ProductForEdit["variants"][number];

const toPaise = (v: FormDataEntryValue | null) =>
  Math.round(Number(String(v ?? "").replace(/[^\d.]/g, "")) * 100);
const rupees = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

/**
 * Sizes and colours of a product, each with its own SKU, price, MRP and stock. These apply at once
 * (like price changes on the products list); only the listing details above wait for approval.
 */
export function VariantManager({
  productId,
  variants,
  used,
}: {
  productId: string;
  variants: Variant[];
  used: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const onSale = variants.filter((v) => v.isActive).length;

  return (
    <section aria-labelledby="variants-title">
      <h2 id="variants-title" className="text-body font-semibold text-ink">
        {ts("seller.products.variantsTitle")}
      </h2>
      <p className="mt-1 text-body-sm text-ink-2">
        {ts("seller.products.variantsNote")}
      </p>
      <ul className="mt-3 flex flex-col divide-y divide-line rounded-sm border border-line">
        {variants.map((v) => (
          <li key={v.id} className="p-3">
            {editing === v.id ? (
              <VariantForm
                productId={productId}
                variant={v}
                used={used}
                canRemove={!v.isActive || onSale > 1}
                onDone={() => setEditing(null)}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="text-body-sm font-medium text-ink">{v.label}</p>
                  <p className="truncate text-caption text-ink-3">{ts("seller.products.sku", { sku: v.sku })}</p>
                </div>
                {v.isActive ? null : <Chip tone="neutral">{ts("seller.products.notOnSale")}</Chip>}
                <p className="text-body-sm text-ink-2 tabular-nums">{ts("seller.products.inStockCount", { count: v.onHand })}</p>
                <p className="text-body-sm text-ink tabular-nums sm:w-24 sm:text-right">
                  <span className="font-semibold">{money(v.pricePaise)}</span>
                  {v.mrpPaise > v.pricePaise ? (
                    <span className="block text-caption text-ink-3 line-through">
                      {money(v.mrpPaise)}
                    </span>
                  ) : null}
                </p>
                <Button size="sm" variant="ghost" className="ml-auto sm:ml-0" onClick={() => setEditing(v.id)}>
                  {ts("seller.common.edit")}
                  <span className="sr-only"> {v.label}</span>
                </Button>
              </div>
            )}
          </li>
        ))}
        {adding ? (
          <li className="p-3">
            <VariantForm
              productId={productId}
              used={used}
              canRemove={false}
              onDone={() => setAdding(false)}
            />
          </li>
        ) : null}
      </ul>
      {adding || used ? null : (
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => setAdding(true)}>
          <Plus size={16} aria-hidden /> {ts("seller.products.addVariant")}
        </Button>
      )}
    </section>
  );
}

function VariantForm({
  productId,
  variant,
  used,
  canRemove,
  onDone,
}: {
  productId: string;
  variant?: Variant;
  used: boolean;
  canRemove: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pricePaise = toPaise(f.get("price"));
    const mrpRaw = String(f.get("mrp") ?? "").trim();
    const mrpPaise = mrpRaw ? toPaise(mrpRaw) : pricePaise;
    const onHand = Number(f.get("stock"));
    const size = String(f.get("size") ?? "").trim();
    const colour = String(f.get("colour") ?? "").trim();
    if (!variant && !size && !colour) return setError(ts("seller.products.variantNeedsSizeOrColour"));
    if (!(pricePaise >= 100)) return setError(ts("seller.products.enterSellingPrice"));
    if (pricePaise > mrpPaise) return setError(ts("seller.products.priceAboveMrp"));
    if (String(f.get("stock") ?? "").trim() === "" || !Number.isInteger(onHand) || onHand < 0)
      return setError(ts("seller.products.stockWholeNumber"));
    if (variant && onHand < variant.reserved)
      return setError(ts("seller.products.belowReserved", { count: variant.reserved }));
    setBusy("save");
    setError(null);
    try {
      await clientApi.seller.saveVariant({
        productId,
        variantId: variant?.id,
        variant: {
          size,
          colour,
          sku: String(f.get("sku") ?? "").trim(),
          pricePaise,
          mrpPaise,
          onHand,
        },
      });
      router.refresh();
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!variant) return;
    setBusy("remove");
    setError(null);
    try {
      await clientApi.seller.removeVariant({ variantId: variant.id });
      router.refresh();
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  const name = variant ? variant.label : ts("seller.products.newOption");
  const field = (
    n: string,
    label: string,
    value: string | number | undefined,
    numeric?: "decimal" | "numeric",
  ) => (
    <label className="flex flex-col gap-1 text-caption text-ink-2">
      {label}
      <input
        name={n}
        defaultValue={value}
        maxLength={40}
        inputMode={numeric}
        aria-label={`${label}, ${name}`}
        className={cn(inputClass, numeric && "tabular-nums")}
      />
    </label>
  );

  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-3 rounded-sm bg-canvas p-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {field("size", ts("seller.products.size"), variant?.size)}
        {field("colour", ts("seller.products.colour"), variant?.colour)}
        {field("sku", ts("seller.products.yourSku"), variant?.sku)}
        {field("price", ts("seller.products.priceRupee"), variant ? rupees(variant.pricePaise) : "", "decimal")}
        {used ? null : field("mrp", ts("seller.products.mrpRupee"), variant ? rupees(variant.mrpPaise) : "", "decimal")}
        {field("stock", ts("seller.stock.inStock"), variant ? variant.onHand : "", "numeric")}
      </div>
      {variant ? null : (
        <p className="text-caption text-ink-3">{ts("seller.products.skuAutoNote")}</p>
      )}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={busy === "save"} disabled={busy !== null}>
          {variant ? ts("seller.common.save") : ts("seller.common.add")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={busy !== null}>
          {ts("seller.common.cancel")}
        </Button>
        {variant && canRemove ? (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto text-danger"
            loading={busy === "remove"}
            disabled={busy !== null}
            onClick={remove}
          >
            {ts("seller.common.remove")}
            <span className="sr-only"> {variant.label}</span>
          </Button>
        ) : null}
      </div>
      {variant && canRemove ? (
        <p className="text-caption text-ink-3">
          {ts("seller.products.removeVariantNote")}
        </p>
      ) : null}
    </form>
  );
}
