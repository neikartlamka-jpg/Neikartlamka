import {
  BookOpenText,
  Basket,
  DeviceMobile,
  Drop,
  Leaf,
  Recycle,
  TShirt,
  Armchair,
  Package,
  Storefront,
  type Icon,
} from "@/components/icons";
import { cn } from "@toumun/ui-web";

const ICONS: Record<string, Icon<"duotone">> = {
  grocery: Basket,
  local: Leaf,
  fashion: TShirt,
  electronics: DeviceMobile,
  home: Armchair,
  beauty: Drop,
  stationery: BookOpenText,
  "second-hand": Recycle,
  shop: Storefront,
};

/**
 * What shows when a product has no usable photo: unbleached cotton with the category's icon and
 * the shop's initial, like a label pinned to cloth. Never an empty colour block (design spec §2).
 */
export function LoomTile({
  category,
  shop,
  className,
  size = "md",
}: {
  /** Category slug or ltree path ("grocery.rice" / "grocery/rice"); only the first part is used. */
  category?: string | null;
  shop?: string | null;
  className?: string;
  size?: "sm" | "md";
}) {
  const root = (category ?? "").split(/[./]/)[0] ?? "";
  const Icon = ICONS[root] ?? Package;
  const initial = shop?.trim()[0]?.toUpperCase();
  return (
    <div
      aria-hidden="true"
      className={cn(
        "absolute inset-0 flex items-center justify-center bg-loom text-ink-3",
        "bg-[repeating-linear-gradient(90deg,rgb(22_26_24/0.025)_0_1px,transparent_1px_4px),repeating-linear-gradient(0deg,rgb(22_26_24/0.025)_0_1px,transparent_1px_4px)]",
        className,
      )}
    >
      <Icon size={size === "sm" ? 22 : 40} weight="duotone" />
      {initial && size === "md" ? (
        <span className="absolute right-2 bottom-2 inline-flex size-6 items-center justify-center rounded-full bg-surface/80 text-caption font-semibold text-ink-2">
          {initial}
        </span>
      ) : null}
    </div>
  );
}
