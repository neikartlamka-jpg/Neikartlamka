"use client";

import { useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { SellerProduct } from "@toumun/contracts";
import { Button, buttonClass, cn, inputClass } from "@toumun/ui-web";
import { Chip, type ChipTone } from "@/components/hub";
import { clientApi, errorMessage } from "@/lib/client-api";
import { PRODUCT_COLS } from "@/lib/menu";
import { money } from "@/lib/format";
import { ts } from "@toumun/i18n/seller";

type Variant = SellerProduct["variants"][number];

const toPaise = (v: FormDataEntryValue | null) =>
  Math.round(Number(String(v ?? "").replace(/[^\d.]/g, "")) * 100);
const rupees = (paise: number) =>
  paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);

function stockNote(v: Variant): { text: string; tone: ChipTone } {
  const free = v.onHand - v.reserved;
  if (!v.isActive) return { text: ts("seller.products.notOnSale"), tone: "neutral" };
  if (free <= 0) return { text: ts("seller.stock.outOfStock"), tone: "danger" };
  if (free <= 5) return { text: ts("seller.products.onlyLeft", { count: free }), tone: "warning" };
  return { text: ts("seller.products.available", { count: free }), tone: "neutral" };
}

function VariantEditor({
  productTitle,
  variant,
  onDone,
}: {
  productTitle: string;
  variant: Variant;
  onDone: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = variant.id;

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pricePaise = toPaise(f.get("price"));
    const mrpPaise = toPaise(f.get("mrp"));
    const onHand = Number(f.get("stock"));
    if (!Number.isInteger(onHand) || onHand < 0)
      return setError(ts("seller.products.stockWholeNumber"));
    if (!(pricePaise >= 100) || !(mrpPaise >= 100)) return setError(ts("seller.products.pricesMin"));
    if (pricePaise > mrpPaise) return setError(ts("seller.products.priceAboveMrp"));
    if (onHand < variant.reserved)
      return setError(ts("seller.products.belowReserved", { count: variant.reserved }));
    setBusy(true);
    setError(null);
    try {
      await clientApi.seller.updateVariant({
        variantId: id,
        pricePaise,
        mrpPaise,
        onHand,
        isActive: f.get("active") === "on",
      });
      router.refresh();
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const label = (field: string) =>
    variant.label === "Standard"
      ? ts("seller.products.fieldFor", { field, product: productTitle })
      : ts("seller.products.fieldForVariant", { field, product: productTitle, variant: variant.label });
  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-3 rounded-sm bg-canvas p-3">
      <div className="grid grid-cols-3 gap-3">
        <label className="flex flex-col gap-1 text-caption text-ink-2">
          {ts("seller.stock.inStock")}
          <input
            name="stock"
            type="number"
            inputMode="numeric"
            min={0}
            max={100000}
            step={1}
            defaultValue={variant.onHand}
            aria-label={label(ts("seller.products.colStock"))}
            className={cn(inputClass, "tabular-nums")}
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-ink-2">
          {ts("seller.products.sellingPriceRupee")}
          <input
            name="price"
            inputMode="decimal"
            defaultValue={rupees(variant.pricePaise)}
            aria-label={label(ts("seller.products.sellingPriceInRupees"))}
            className={cn(inputClass, "tabular-nums")}
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-ink-2">
          {ts("seller.products.mrpRupee")}
          <input
            name="mrp"
            inputMode="decimal"
            defaultValue={rupees(variant.mrpPaise)}
            aria-label={label(ts("seller.products.mrpInRupees"))}
            className={cn(inputClass, "tabular-nums")}
          />
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-body-sm text-ink">
        <input
          name="active"
          type="checkbox"
          defaultChecked={variant.isActive}
          className="size-4 accent-navy"
        />
        {ts("seller.products.onSale")}
      </label>
      {variant.reserved > 0 ? (
        <p className="text-caption text-ink-3">
          {ts("seller.products.heldForOrders", { count: variant.reserved })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {ts("seller.common.save")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone} disabled={busy}>
          {ts("seller.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

function statusOf(p: SellerProduct): { text: string; tone: ChipTone } {
  if (p.status === "draft") return { text: ts("seller.products.statusDraft"), tone: "neutral" };
  if (p.status === "pending_review") return { text: ts("seller.products.pendingApproval"), tone: "warning" };
  if (p.status === "rejected") return { text: ts("seller.products.rejected"), tone: "danger" };
  if (p.status !== "active") return { text: ts("seller.products.statusArchived"), tone: "neutral" };
  const free = p.variants.filter((v) => v.isActive).reduce((n, v) => n + v.onHand - v.reserved, 0);
  if (free <= 0) return { text: ts("seller.stock.outOfStock"), tone: "danger" };
  return { text: ts("seller.products.statusActive"), tone: "success" };
}

function priceRange(vs: Variant[]) {
  const ps = vs.map((v) => v.pricePaise);
  const lo = Math.min(...ps);
  const hi = Math.max(...ps);
  return lo === hi ? money(lo) : ts("seller.products.priceRange", { lo: money(lo), hi: money(hi) });
}

export function ProductRow({
  product,
  selected = false,
  onSelect,
}: {
  product: SellerProduct;
  /** Bulk hide/show (SW1): whether this row is ticked, and how to tick it. No checkbox without `onSelect`. */
  selected?: boolean;
  onSelect?: (selected: boolean) => void;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const visible = product.status === "active";
  const canToggle = visible || product.status === "archived";
  const status = statusOf(product);
  const single = product.variants.length === 1 ? product.variants[0]! : null;
  const free = product.variants.reduce((n, v) => n + Math.max(0, v.onHand - v.reserved), 0);

  const canSubmit = product.status === "draft" || product.status === "rejected";
  async function submitForApproval() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.seller.submitProduct({ id: product.id });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.seller.setProductVisible({ productId: product.id, visible: !visible });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const variantName = (v: Variant) =>
    `${product.title}${v.label === "Standard" ? "" : `, ${v.label}`}`;

  return (
    <article
      className={cn(
        "px-4 py-3 transition-colors duration-150",
        !visible && "bg-canvas/60",
        selected && canToggle && "bg-navy-subtle/40",
      )}
    >
      <div className={cn("flex flex-wrap items-start gap-x-3 gap-y-2", PRODUCT_COLS)}>
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
          {onSelect ? (
            <input
              type="checkbox"
              checked={selected && canToggle}
              disabled={!canToggle}
              onChange={(e) => onSelect(e.target.checked)}
              aria-label={
                canToggle
                  ? ts("seller.products.selectTitle", { title: product.title })
                  : ts("seller.products.cantToggleTitle", { title: product.title })
              }
              title={canToggle ? undefined : ts("seller.products.cantToggle")}
              className="size-4 shrink-0 accent-navy disabled:opacity-40"
            />
          ) : null}
          <span className="relative size-12 shrink-0 overflow-hidden rounded-xs border border-line bg-sunken">
            {product.imageKey ? (
              <Image
                src={product.imageKey}
                alt=""
                fill
                sizes="48px"
                className={cn("object-cover", !visible && "opacity-60")}
              />
            ) : null}
          </span>
          <div className="min-w-0">
            <h3 className="line-clamp-2 text-body-sm font-semibold break-words text-ink">
              <Link href={`/products/${product.id}`} className="hover:text-navy hover:underline">
                {product.title}
              </Link>
            </h3>
            <p className="truncate text-caption text-ink-3">
              {single
                ? ts("seller.products.categorySku", { category: product.category, sku: single.sku })
                : ts("seller.products.categoryOptions", {
                    category: product.category,
                    count: product.variants.length,
                  })}
            </p>
          </div>
        </div>
        <div className="xl:order-none">
          <Chip tone={status.tone}>{status.text}</Chip>
        </div>
        <p className="hidden text-right text-body-sm text-ink tabular-nums xl:block">
          <span className="font-semibold">{priceRange(product.variants)}</span>
          {single && single.mrpPaise > single.pricePaise ? (
            <span className="block text-caption text-ink-3 line-through">
              {money(single.mrpPaise)}
            </span>
          ) : null}
        </p>
        <p className="hidden text-right text-body-sm tabular-nums xl:block">
          {single ? (
            <span
              className={cn(
                stockNote(single).tone === "danger"
                  ? "text-danger"
                  : stockNote(single).tone === "warning"
                    ? "text-warning"
                    : "text-ink",
              )}
            >
              {stockNote(single).text}
            </span>
          ) : (
            <span className="text-ink">{ts("seller.products.available", { count: free })}</span>
          )}
        </p>
        <p className="hidden text-right text-body-sm text-ink-2 tabular-nums xl:block">
          {product.soldCount}
        </p>
        {/* Small screens: price and stock in one line */}
        <p className="w-full text-caption text-ink-2 xl:hidden">
          <span className="font-semibold text-ink">{priceRange(product.variants)}</span>
          {", "}
          {single
            ? stockNote(single).text.toLowerCase()
            : ts("seller.products.available", { count: free })}
          {product.soldCount ? `, ${ts("seller.products.soldCount", { count: product.soldCount })}` : ""}
        </p>
        <div className="flex w-full items-center gap-1 xl:w-auto xl:justify-end">
          {single ? (
            <Button
              size="sm"
              variant="secondary"
              className="h-9 px-2.5"
              onClick={() => setEditing(editing ? null : single.id)}
              aria-expanded={editing === single.id}
            >
              {ts("seller.products.priceAndStock")}
              <span className="sr-only"> {ts("seller.products.ofTitle", { title: product.title })}</span>
            </Button>
          ) : null}
          <Link
            href={`/products/${product.id}`}
            className={buttonClass({ size: "sm", variant: "ghost", className: "h-9 px-2.5" })}
          >
            {ts("seller.common.edit")}
            <span className="sr-only"> {product.title}</span>
          </Link>
          {canSubmit ? (
            <Button
              size="sm"
              variant="secondary"
              className="h-9 px-2.5"
              loading={busy}
              onClick={submitForApproval}
            >
              {ts("seller.products.sendForApproval")}
              <span className="sr-only"> {product.title}</span>
            </Button>
          ) : null}
          {canToggle ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-9 px-2.5"
              loading={busy}
              onClick={toggle}
            >
              {visible ? ts("seller.products.hide") : ts("seller.products.show")}
              <span className="sr-only"> {product.title}</span>
            </Button>
          ) : null}
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      {product.status === "rejected" ? (
        <p className="mt-2 text-caption text-ink-2">
          <Link href={`/products/${product.id}`} className="text-navy underline">
            {ts("seller.products.seeWhyRejected")}
          </Link>
          {ts("seller.products.seeWhyRejectedSuffix")}
        </p>
      ) : null}

      {single ? (
        editing === single.id ? (
          <div className="mt-3">
            <VariantEditor
              productTitle={product.title}
              variant={single}
              onDone={() => setEditing(null)}
            />
          </div>
        ) : null
      ) : (
        <ul
          className={cn(
            "mt-2 flex flex-col divide-y divide-line rounded-xs border border-line bg-surface",
            onSelect ? "md:ml-[5.5rem]" : "md:ml-15",
          )}
        >
          {product.variants.map((v) => {
            const note = stockNote(v);
            return (
              <li key={v.id} className="px-3 py-2">
                {editing === v.id ? (
                  <VariantEditor
                    productTitle={product.title}
                    variant={v}
                    onDone={() => setEditing(null)}
                  />
                ) : (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="text-body-sm font-medium text-ink">{v.label}</p>
                      <p className="truncate text-caption text-ink-3">{ts("seller.products.sku", { sku: v.sku })}</p>
                    </div>
                    <Chip tone={note.tone}>{note.text}</Chip>
                    <p className="w-24 text-right text-body-sm text-ink tabular-nums">
                      <span className="font-semibold">{money(v.pricePaise)}</span>
                      {v.mrpPaise > v.pricePaise ? (
                        <span className="block text-caption text-ink-3 line-through">
                          {money(v.mrpPaise)}
                        </span>
                      ) : null}
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-9"
                      onClick={() => setEditing(v.id)}
                    >
                      {ts("seller.common.edit")}
                      <span className="sr-only">
                        {" "}
                        {ts("seller.products.stockAndPriceOf", { name: variantName(v) })}
                      </span>
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
