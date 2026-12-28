import type { SortOption } from "@toumun/contracts";

export type SP = Record<string, string | string[] | undefined>;

/** Sort options in the order shown; labels are `web.sort.<option>` in the catalogue. */
export const SORTS: SortOption[] = [
  "relevance",
  "popular",
  "nearest",
  "price_asc",
  "price_desc",
  "rating",
  "newest",
];
const list = (v: string | string[] | undefined) =>
  (v == null ? [] : Array.isArray(v) ? v : [v]).filter(Boolean);
const rupeesToPaise = (v: string | string[] | undefined) => {
  const n = Number(Array.isArray(v) ? v[0] : v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : undefined;
};

/** URL search params → API input. Everything is validated again by the API. */
export function parseListing(sp: SP) {
  const sort = SORTS.includes(sp.sort as SortOption) ? (sp.sort as SortOption) : "relevance";
  const stores = list(sp.shop).slice(0, 20);
  const origin = list(sp.origin).slice(0, 10);
  const brands = list(sp.brand)
    .filter((b) => b.length <= 80)
    .slice(0, 20);
  const condition =
    sp.cond === "new"
      ? ("new" as const)
      : sp.cond === "used"
        ? ("second_hand" as const)
        : undefined;
  const minRating = Number(sp.rating);
  const filters = {
    ...(rupeesToPaise(sp.min) ? { minPrice: rupeesToPaise(sp.min) } : {}),
    ...(rupeesToPaise(sp.max) ? { maxPrice: rupeesToPaise(sp.max) } : {}),
    ...(stores.length ? { storeSlugs: stores } : {}),
    ...(origin.length ? { origin } : {}),
    ...(minRating >= 1 && minRating <= 5 ? { minRating } : {}),
    ...(sp.instock === "1" ? { inStock: true } : {}),
    ...(brands.length ? { brands } : {}),
    ...(condition ? { condition } : {}),
    ...(sp.today === "1" ? { deliveryToday: true } : {}),
  };
  const cursor = typeof sp.cursor === "string" && sp.cursor.length <= 64 ? sp.cursor : undefined;
  return {
    sort,
    filters,
    cursor,
    stores,
    origin,
    brands,
    condition,
    minRating: minRating || 0,
    inStock: sp.instock === "1",
    deliveryToday: sp.today === "1",
  };
}

/** A filter form's current values as search params (repeated names become lists). */
export function formToSP(data: FormData): SP {
  const sp: SP = {};
  for (const [k, v] of data) {
    if (typeof v !== "string" || v === "") continue;
    const cur = sp[k];
    sp[k] = cur == null ? v : Array.isArray(cur) ? [...cur, v] : [cur, v];
  }
  return sp;
}

export function withParams(base: string, sp: SP, patch: Record<string, string | null>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(sp))
    for (const x of list(v)) if (!(k in patch) && k !== "cursor") u.append(k, x);
  for (const [k, v] of Object.entries(patch)) if (v != null) u.set(k, v);
  const q = u.toString();
  return q ? `${base}?${q}` : base;
}
