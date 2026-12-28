import { ta } from "@toumun/i18n/admin";
import { Chip } from "@/components/ui";
import { routeTitle, sectionTitle } from "@/lib/routes";

/** 0.253 → "25.3%" (one decimal, dropped when whole). */
export const pctText = (x: number | null | undefined) =>
  x === null || x === undefined ? "—" : `${Math.round(x * 1000) / 10}%`;

export function StockChip({ stock }: { stock: "ok" | "low" | "out" }) {
  return (
    <Chip tone={stock === "out" ? "danger" : stock === "low" ? "warning" : "success"}>
      {ta(`admin.ownStore.stock.${stock}`)}
    </Chip>
  );
}

/** Rupees typed by staff ("249", "249.50", "1,299") → paise, or null when it isn't a sane amount. */
export function rupeesToPaise(v: string): number | null {
  const s = v.replace(/[,\s₹]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** Paise → the plain rupee text an input shows ("249" or "249.50"). */
export const paiseToRupees = (p: number | null | undefined) =>
  p === null || p === undefined ? "" : p % 100 === 0 ? String(p / 100) : (p / 100).toFixed(2);

/**
 * Breadcrumbs for pages under /own-store: "Products › Own store" on the section pages, "Own store › Products"
 * deeper down (crumb labels must stay unique).
 */
export const ownStoreCrumbs = (...extra: { label: string; href?: string }[]) =>
  extra.length
    ? [{ label: routeTitle("ownStore"), href: "/own-store" }, ...extra]
    : [
        { label: sectionTitle("products"), href: "/products" },
        { label: routeTitle("ownStore"), href: "/own-store" },
      ];
