import { ta } from "@toumun/i18n/admin";
import type { CommissionCategoryOption, CommissionRuleRow } from "@toumun/contracts";
import { money } from "@/lib/format";

/** "12.50" → 1250 paise; null when it isn't a plain rupee amount. */
export function rupeesToPaise(v: string): number | null {
  const t = v.trim().replace(/,/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** "7.5" → 750 basis points; null outside 0–50 or with more than two decimals. */
export function percentToBps(v: string): number | null {
  const t = v.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps <= 5000 ? bps : null;
}

export const bpsText = (bps: number) =>
  `${(bps / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`;
export const paiseInput = (p: number | null) => (p == null ? "" : String(p / 100));

/** Category with its parents: indented by depth in pickers. */
export const categoryLabel = (c: CommissionCategoryOption) => c.name;

/** "Every sale", "Grocery › Rice", "Lalmuanpuii Store", "Lalmuanpuii Store · Grocery". */
export function ruleTarget(
  r: Pick<CommissionRuleRow, "scope" | "categoryName" | "sellerName">,
): string {
  const parts = [r.sellerName, r.categoryName].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return r.scope === "promotion"
    ? ta("admin.commission.everything")
    : ta("admin.commission.everything");
}

/** "8%", "5% + ₹10 per item". */
export function rateText(r: { percentBps: number; fixedPaise: number }): string {
  return r.fixedPaise
    ? `${bpsText(r.percentBps)} ${ta("admin.commission.perItem", { amount: money(r.fixedPaise) })}`
    : bpsText(r.percentBps);
}

export const SCOPE_ORDER = [
  "promotion",
  "seller_category",
  "seller",
  "category",
  "platform",
] as const;

/** A datetime-local value (browser zone) from an ISO time, and back. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
