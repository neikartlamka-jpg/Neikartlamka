/**
 * Marketing units (contracts/admin-marketing.ts): percent values are basis points (1000 = 10%), money is paise,
 * dates are ISO strings with an offset. Staff type rupees, percents and India-time dates; these convert both ways.
 * Server and client safe.
 */
import { ta } from "@toumun/i18n/admin";
import type { Tone } from "@toumun/ui-web";
import type {
  AdKind,
  AdPlacement,
  AdState,
  AdminCouponRow,
  AdminAuditEntry,
  CouponState,
  OfferState,
} from "@toumun/contracts";
import { date, money } from "@/lib/format";

const IST_MS = 330 * 60_000;

/** ISO → the value of an `<input type="datetime-local">` in India time ("2026-12-25T10:00"). */
export function toIstInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  return new Date(t + IST_MS).toISOString().slice(0, 16);
}

/** A datetime-local value typed in India time → ISO with the +05:30 offset, or null when blank/invalid. */
export function fromIstInput(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return null;
  return `${s}:00+05:30`;
}

/** Now, rounded down to the minute, as a datetime-local value in India time. */
export const istNow = (plusDays = 0) =>
  toIstInput(new Date(Date.now() + plusDays * 86_400_000).toISOString());

/** "1,250.50" / "₹ 99" → paise. NaN when it isn't a number; null when blank. */
export function rupeesToPaise(v: string | null | undefined): number | null {
  const s = String(v ?? "").replace(/[,₹\s]/g, "");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return Number.NaN;
  return Math.round(Number(s) * 100);
}
export const paiseToRupees = (p: number | null | undefined) =>
  p === null || p === undefined ? "" : String(p / 100);

/** "12.5" → 1250 basis points; NaN when it isn't a number; null when blank. */
export function percentToBp(v: string | null | undefined): number | null {
  const s = String(v ?? "").replace(/[%\s]/g, "");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return Number.NaN;
  return Math.round(Number(s) * 100);
}
export const bpToPercent = (bp: number) => String(bp / 100);

/** Whole number from a field; null when blank; NaN when not a whole number. */
export function intOrNull(v: string | null | undefined): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  return /^\d+$/.test(s) ? Number(s) : Number.NaN;
}

/* Words --------------------------------------------------------------------- */

/** "10% off, up to ₹200" / "₹50 off" / "Free delivery". */
export function discountText(
  type: "percent" | "flat" | "free_delivery",
  value: number,
  maxDiscountPaise: number | null,
): string {
  if (type === "free_delivery") return ta("admin.coupons.value.free");
  if (type === "flat") return ta("admin.promotions.amountOff", { amount: money(value) });
  return maxDiscountPaise
    ? ta("admin.coupons.value.percentCap", { value: value / 100, cap: money(maxDiscountPaise) })
    : ta("admin.promotions.percentOff", { value: value / 100 });
}

export function couponScopeText(c: Pick<AdminCouponRow, "scope" | "categoryName" | "storeName">) {
  switch (c.scope) {
    case "all":
      return ta("admin.coupons.scope.all");
    case "first_order":
      return ta("admin.coupons.scope.firstOrder");
    case "category":
      return ta("admin.coupons.scope.categoryNamed", { name: c.categoryName ?? "—" });
    case "seller":
      return ta("admin.coupons.scope.shopNamed", { name: c.storeName ?? "—" });
  }
}

export const fundedByText = (f: "platform" | "seller") =>
  f === "platform" ? ta("admin.coupons.paidBy.platform") : ta("admin.coupons.paidBy.seller");

/** "25 Dec 2026 – 1 Jan 2027" or "From 25 Dec 2026". */
export const rangeText = (from: string, to: string | null) =>
  to
    ? ta("admin.marketing.range", { from: date(from), to: date(to) })
    : ta("admin.marketing.from", { from: date(from) });

/* States -------------------------------------------------------------------- */

export const COUPON_STATE: Record<CouponState, { label: string; tone: Tone }> = {
  active: { label: ta("admin.coupons.state.active"), tone: "success" },
  scheduled: { label: ta("admin.coupons.state.scheduled"), tone: "info" },
  paused: { label: ta("admin.coupons.state.paused"), tone: "warning" },
  expired: { label: ta("admin.coupons.state.expired"), tone: "neutral" },
  used_up: { label: ta("admin.coupons.state.usedUp"), tone: "neutral" },
  archived: { label: ta("admin.coupons.state.archived"), tone: "neutral" },
};

export const OFFER_STATE: Record<OfferState, { label: string; tone: Tone }> = {
  live: { label: ta("admin.offers.state.live"), tone: "success" },
  scheduled: { label: ta("admin.offers.state.scheduled"), tone: "info" },
  paused: { label: ta("admin.offers.state.paused"), tone: "warning" },
  ended: { label: ta("admin.offers.state.ended"), tone: "neutral" },
  archived: { label: ta("admin.offers.state.archived"), tone: "neutral" },
};

export const AD_STATE: Record<AdState, { label: string; tone: Tone }> = {
  live: { label: ta("admin.ads.state.live"), tone: "success" },
  scheduled: { label: ta("admin.ads.state.scheduled"), tone: "info" },
  paused: { label: ta("admin.ads.state.paused"), tone: "warning" },
  ended: { label: ta("admin.ads.state.ended"), tone: "neutral" },
  cancelled: { label: ta("admin.ads.state.cancelled"), tone: "danger" },
};

export const AD_KIND_LABEL: Record<AdKind, string> = {
  banner: ta("admin.ads.kind.banner"),
  featured_product: ta("admin.ads.kind.product"),
  featured_seller: ta("admin.ads.kind.shop"),
  featured_brand: ta("admin.ads.kind.brand"),
};

export const AD_PLACEMENT_LABEL: Record<AdPlacement, string> = {
  home_banners: ta("admin.ads.placement.homeBanners"),
  home_products: ta("admin.ads.placement.homeProducts"),
  home_shops: ta("admin.ads.placement.homeShops"),
};

/** Click rate as "2.4%", or "—" before anyone has seen it. */
export const clickRate = (views: number, clicks: number) =>
  views > 0 ? `${((clicks / views) * 100).toFixed(1)}%` : "—";

/* History ------------------------------------------------------------------- */

/** Same shape as MarketingHistoryEntry. */
type HistoryEntry = AdminAuditEntry;

const VERB: Record<string, string> = {
  create: ta("admin.marketing.history.created"),
  created: ta("admin.marketing.history.created"),
  save: ta("admin.marketing.history.edited"),
  update: ta("admin.marketing.history.edited"),
  updated: ta("admin.marketing.history.edited"),
  edit: ta("admin.marketing.history.edited"),
  pause: ta("admin.marketing.history.paused"),
  paused: ta("admin.marketing.history.paused"),
  resume: ta("admin.marketing.history.resumed"),
  resumed: ta("admin.marketing.history.resumed"),
  archive: ta("admin.marketing.history.archived"),
  archived: ta("admin.marketing.history.archived"),
  restore: ta("admin.marketing.history.restored"),
  restored: ta("admin.marketing.history.restored"),
  unarchive: ta("admin.marketing.history.restored"),
  end: ta("admin.marketing.history.ended"),
  ended: ta("admin.marketing.history.ended"),
  cancel: ta("admin.marketing.history.cancelled"),
  cancelled: ta("admin.marketing.history.cancelled"),
};

/**
 * History entries with their action in words. The shared <History> shows unknown actions as written, so we
 * swap "coupon.pause" for "Paused it" before handing the entries over.
 */
export function historyInWords(items: HistoryEntry[]): HistoryEntry[] {
  return items.map((h) => {
    const last = h.action.split(".").at(-1) ?? h.action;
    return { ...h, action: VERB[last] ?? last.replace(/_/g, " ") };
  });
}
