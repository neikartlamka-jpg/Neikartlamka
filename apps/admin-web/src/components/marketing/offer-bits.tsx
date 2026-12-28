/** Server-safe pieces for special offers: the product preview stack and the "what it covers" line. */
import { ta } from "@toumun/i18n/admin";
import { SquaresFour } from "@phosphor-icons/react/ssr";
import type { AdminOfferRow, PickedProduct } from "@toumun/contracts";
import { Thumb } from "@/components/ui";

export function offerTargetText(
  o: Pick<AdminOfferRow, "target" | "categoryName" | "productCount">,
) {
  return o.target === "category"
    ? ta("admin.coupons.scope.categoryNamed", { name: o.categoryName ?? "—" })
    : ta("admin.offers.productCount", { count: o.productCount });
}

/**
 * Up to three product photos in fixed square frames, slightly overlapped, with "+N" for the rest. A category
 * offer shows a category tile instead. Fixed width, so rows line up and nothing pushes the layout.
 */
export function OfferPreview({
  items,
  total,
  target,
}: {
  items: PickedProduct[];
  total: number;
  target: "products" | "category";
}) {
  if (target === "category")
    return (
      <span aria-hidden="true" className="flex w-28 shrink-0">
        <span className="inline-flex size-10 items-center justify-center rounded-sm border border-line bg-navy-subtle text-navy">
          <SquaresFour size={20} />
        </span>
      </span>
    );
  const shown = items.slice(0, 3);
  const more = Math.max(0, total - shown.length);
  return (
    <span aria-hidden="true" className="flex w-28 shrink-0 items-center">
      {shown.map((p, i) => (
        <Thumb
          key={p.id}
          imageKey={p.imageKey}
          size={40}
          className={i ? "-ml-4 ring-2 ring-surface" : "ring-2 ring-surface"}
        />
      ))}
      {more > 0 ? (
        <span className="num -ml-4 inline-flex size-10 shrink-0 items-center justify-center rounded-sm border border-line bg-sunken text-micro font-semibold text-ink-2 ring-2 ring-surface">
          +{more > 99 ? "99" : more}
        </span>
      ) : null}
    </span>
  );
}
