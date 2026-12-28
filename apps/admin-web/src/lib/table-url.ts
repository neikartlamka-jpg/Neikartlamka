/** URL and cookie helpers shared by DataTable's server and client parts. */
export type Params = Record<string, string | undefined>;

/** Params that pick a page of results: reset whenever filters or sort change. */
export const PAGE_KEYS = ["cursor", "page"];

export function buildQuery(params: Params, change: Params = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...params, ...change })) if (v) p.set(k, v);
  return p.toString();
}

/** Hidden column keys per table, "." separated ("-" = none hidden). */
export const COLS_COOKIE = (id: string) => `tb-cols-${id}`;
/** "compact" or "comfortable", for every table. */
export const DENSITY_COOKIE = "tb-density";
