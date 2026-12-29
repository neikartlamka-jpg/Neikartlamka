import Link from "@/components/link";
import { CaretLeft, CaretRight, SlidersHorizontal, X } from "@phosphor-icons/react/ssr";
import type { ProductCard } from "@toumun/contracts";
import { EmptyState, buttonClass, inputClass } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import type { Translate } from "@toumun/i18n";
import { SORTS, parseListing, withParams, type SP } from "@/lib/listing";
import { getT } from "@/lib/prefs";
import { richText } from "@/lib/rich-text";
import { ProductGrid } from "./product-card";
import { FilterForm, ShowResultsButton, type CountQuery } from "./filter-form";
import { SortSelect } from "./sort-select";

/** Whole rupees with Indian grouping (₹12,499), short enough for the narrow price boxes. */
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

interface Facets {
  stores: { slug: string; name: string; count: number }[];
  brands: { slug: string; name: string; count: number }[];
  availability: { inStock: number; newCount: number; secondHandCount: number };
  origins: { value: string; count: number }[];
  price: { min: number; max: number };
}

/** Filters are a plain GET form: they work before JavaScript loads and every state is a shareable URL. */
function Filters({
  facets,
  sp,
  base,
  hidden,
  auto = false,
  count,
  total,
  t,
}: {
  t: Translate;
  facets: Facets;
  sp: SP;
  base: string;
  hidden?: Record<string, string>;
  /** Desktop sidebar: apply on change (debounced) instead of an Apply button. */
  auto?: boolean;
  /** Phone sheet: what to count for the live "Show N results" button. */
  count?: CountQuery & { point?: { lng: number; lat: number } };
  total?: number;
}) {
  const f = parseListing(sp);
  const box = "size-5 shrink-0 accent-navy";
  const row = "flex min-h-10 cursor-pointer items-center gap-3 text-body-sm text-ink";
  return (
    <FilterForm
      base={base}
      auto={auto}
      count={auto ? undefined : count}
      initialCount={auto ? undefined : total}
      className="flex flex-col gap-5"
    >
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <input type="hidden" name="sort" value={f.sort} />

      <fieldset>
        <legend className="mb-2 text-body-sm font-semibold text-ink">{t("web.filter.price")}</legend>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-caption text-ink-2">
            {t("web.filter.from")}
            <input
              name="min"
              inputMode="numeric"
              pattern="[0-9]*"
              defaultValue={typeof sp.min === "string" ? sp.min : ""}
              placeholder={facets.price.max > 0 ? t("web.filter.min", { amount: rupees(Math.floor(facets.price.min / 100)) }) : undefined}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-caption text-ink-2">
            {t("web.filter.to")}
            <input
              name="max"
              inputMode="numeric"
              pattern="[0-9]*"
              defaultValue={typeof sp.max === "string" ? sp.max : ""}
              placeholder={facets.price.max > 0 ? t("web.filter.max", { amount: rupees(Math.ceil(facets.price.max / 100)) }) : undefined}
              className={inputClass}
            />
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-body-sm font-semibold text-ink">{t("web.filter.availability")}</legend>
        <label className={row}>
          <input
            type="checkbox"
            name="instock"
            value="1"
            defaultChecked={f.inStock}
            className={box}
          />
          <span className="flex-1">{t("web.filter.inStockOnly")}</span>
          <span className="text-caption text-ink-3 tabular-nums">
            {facets.availability.inStock}
          </span>
        </label>
        <label className={row}>
          <input
            type="checkbox"
            name="today"
            value="1"
            defaultChecked={f.deliveryToday}
            className={box}
          />
          <span className="flex-1">{t("web.filter.deliveryToday")}</span>
        </label>
      </fieldset>

      {facets.brands.length > 0 ? (
        <fieldset>
          <legend className="mb-1 text-body-sm font-semibold text-ink">{t("web.filter.brand")}</legend>
          <div className="max-h-64 overflow-y-auto">
            {facets.brands.map((b) => (
              <label key={b.slug} className={row}>
                <input
                  type="checkbox"
                  name="brand"
                  value={b.slug}
                  defaultChecked={f.brands.includes(b.slug)}
                  className={box}
                />
                <span className="flex-1">{b.name}</span>
                <span className="text-caption text-ink-3 tabular-nums">{b.count}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {facets.availability.secondHandCount > 0 || f.condition ? (
        <fieldset>
          <legend className="mb-1 text-body-sm font-semibold text-ink">{t("web.filter.condition")}</legend>
          {(
            [
              ["", t("web.filter.anyCondition"), null],
              ["new", t("web.filter.new"), facets.availability.newCount],
              ["used", t("footer.secondHand"), facets.availability.secondHandCount],
            ] as const
          ).map(([value, label, count]) => (
            <label key={value || "any"} className={row}>
              <input
                type="radio"
                name="cond"
                value={value}
                defaultChecked={
                  (f.condition === "new" ? "new" : f.condition === "second_hand" ? "used" : "") ===
                  value
                }
                className={box}
              />
              <span className="flex-1">{label}</span>
              {count != null ? (
                <span className="text-caption text-ink-3 tabular-nums">{count}</span>
              ) : null}
            </label>
          ))}
        </fieldset>
      ) : null}

      {facets.stores.length > 1 ? (
        <fieldset>
          <legend className="mb-1 text-body-sm font-semibold text-ink">{t("web.filter.shop")}</legend>
          {facets.stores.map((s) => (
            <label key={s.slug} className={row}>
              <input
                type="checkbox"
                name="shop"
                value={s.slug}
                defaultChecked={f.stores.includes(s.slug)}
                className={box}
              />
              <span className="flex-1">{s.name}</span>
              <span className="text-caption text-ink-3 tabular-nums">{s.count}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      <fieldset>
        <legend className="mb-1 text-body-sm font-semibold text-ink">{t("web.sort.rating")}</legend>
        {[4, 3].map((r) => (
          <label key={r} className={row}>
            <input
              type="radio"
              name="rating"
              value={r}
              defaultChecked={f.minRating === r}
              className={box}
            />
            {t("web.filter.starsAndAbove", { stars: r })}
          </label>
        ))}
        <label className={row}>
          <input
            type="radio"
            name="rating"
            value=""
            defaultChecked={!f.minRating}
            className={box}
          />
          {t("web.filter.anyRating")}
        </label>
      </fieldset>

      {facets.origins.length > 1 ? (
        <fieldset>
          <legend className="mb-1 text-body-sm font-semibold text-ink">{t("web.filter.origin")}</legend>
          {facets.origins.map((o) => (
            <label key={o.value} className={row}>
              <input
                type="checkbox"
                name="origin"
                value={o.value}
                defaultChecked={f.origin.includes(o.value)}
                className={box}
              />
              <span className="flex-1">{o.value}</span>
              <span className="text-caption text-ink-3 tabular-nums">{o.count}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {/* Desktop with JS applies on its own; the button stays for no-JS and as the phone sheet's
          sticky "Show results". */}
      <div
        className={
          auto
            ? "flex gap-2 group-data-auto/filters:hidden"
            : "sticky -bottom-[calc(1.25rem+env(safe-area-inset-bottom))] -mx-5 -mb-[calc(1.25rem+env(safe-area-inset-bottom))] flex gap-2 border-t border-line bg-surface px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
        }
      >
        {auto ? (
          <button type="submit" className={buttonClass({ full: true, size: "md" })}>
            {t("web.filter.apply")}
          </button>
        ) : (
          <ShowResultsButton size="lg" />
        )}
        <Link
          href={withParams(base, hidden ?? {}, {})}
          className={buttonClass({ variant: "ghost", size: auto ? "md" : "lg" })}
        >
          {t("web.filter.clear")}
        </Link>
      </div>
    </FilterForm>
  );
}

/** Link that drops one value of one filter, keeping everything else. */
function without(base: string, sp: SP, key: string | string[], value?: string): string {
  const keys = Array.isArray(key) ? key : [key];
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k === "cursor") continue;
    for (const x of v == null ? [] : Array.isArray(v) ? v : [v])
      if (!(keys.includes(k) && (value == null || x === value))) u.append(k, x);
  }
  const q = u.toString();
  return q ? `${base}?${q}` : base;
}

/**
 * Every browse page (category, search) shares this frame: a header panel, a sticky filter
 * sidebar on large screens, a sort bar with active-filter chips, a dense grid and numbered paging.
 */
export async function Listing({
  title,
  intro,
  base,
  sp,
  hidden,
  facets,
  page,
  empty,
  count,
}: {
  /** Lets the phone filter sheet count results live (search query or category path, and the delivery point). */
  count?: CountQuery & { point?: { lng: number; lat: number } };
  title: React.ReactNode;
  intro?: React.ReactNode;
  base: string;
  sp: SP;
  hidden?: Record<string, string>;
  facets: Facets;
  page: { items: ProductCard[]; total: number; nextCursor: string | null };
  empty: React.ReactNode;
}) {
  const t = await getT();
  const f = parseListing(sp);
  const active = Object.keys(f.filters).length;
  const sortOptions = SORTS.map((k) => [k, t(`web.sort.${k}`)] as [string, string]);
  const from = (() => {
    try {
      return f.cursor ? Number(atob(f.cursor.replace(/-/g, "+").replace(/_/g, "/")).slice(2)) : 0;
    } catch {
      return 0;
    }
  })();
  const storeName = (slug: string) => facets.stores.find((s) => s.slug === slug)?.name ?? slug;
  const brandName = (slug: string) => facets.brands.find((b) => b.slug === slug)?.name ?? slug;
  const chips: { label: string; href: string }[] = [
    ...(f.filters.minPrice || f.filters.maxPrice
      ? [
          {
            label:
              f.filters.minPrice && f.filters.maxPrice
                ? `${formatINR(f.filters.minPrice)} – ${formatINR(f.filters.maxPrice)}`
                : f.filters.minPrice
                  ? t("web.filter.over", { amount: formatINR(f.filters.minPrice) })
                  : t("web.filter.under", { amount: formatINR(f.filters.maxPrice!) }),
            href: without(base, sp, ["min", "max"]),
          },
        ]
      : []),
    ...f.brands.map((slug) => ({ label: brandName(slug), href: without(base, sp, "brand", slug) })),
    ...(f.condition
      ? [
          {
            label: f.condition === "new" ? t("web.filter.new") : t("footer.secondHand"),
            href: without(base, sp, "cond"),
          },
        ]
      : []),
    ...f.stores.map((slug) => ({ label: storeName(slug), href: without(base, sp, "shop", slug) })),
    ...f.origin.map((o) => ({ label: t("web.filter.madeIn", { country: o }), href: without(base, sp, "origin", o) })),
    ...(f.minRating
      ? [
          {
            label: t("web.filter.starsChip", { stars: f.minRating }),
            href: without(base, sp, "rating"),
          },
        ]
      : []),
    ...(f.inStock ? [{ label: t("web.filter.inStock"), href: without(base, sp, "instock") }] : []),
    ...(f.deliveryToday ? [{ label: t("web.filter.deliveryToday"), href: without(base, sp, "today") }] : []),
  ];
  const panel = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";
  const pageSize = 24;
  const pageNo = Math.floor(from / pageSize) + 1;
  const pages = Math.max(1, Math.ceil(page.total / pageSize));
  const pageHref = (n: number) =>
    withParams(
      base,
      sp,
      n > 1 ? { cursor: btoa(`o:${(n - 1) * pageSize}`).replace(/=+$/, "") } : {},
    );

  return (
    <div className="container-page flex flex-col gap-2.5 pt-2.5 sm:gap-3 sm:pt-3">
      <div className={`${panel} flex flex-col gap-1 px-3 py-3 sm:px-5 sm:py-4`}>
        {title}
        {intro}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[16rem_minmax(0,1fr)]">
        {/* Desktop: filters always visible. Phones: a bottom sheet. */}
        <aside className="hidden lg:block" aria-label={t("web.listing.filters")}>
          <div className={`${panel} sticky top-32 max-h-[calc(100dvh-9rem)] overflow-y-auto p-4`}>
            <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
              <p className="text-body font-semibold text-ink">{t("web.listing.filters")}</p>
              {active ? (
                <Link
                  href={withParams(base, hidden ?? {}, {})}
                  className="text-body-sm font-medium text-navy hover:underline"
                >
                  {t("web.listing.clearAll")}
                </Link>
              ) : null}
            </div>
            <Filters t={t} facets={facets} sp={sp} base={base} hidden={hidden} auto />
          </div>
        </aside>

        <div className={`${panel} min-w-0`}>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-3 py-2.5 sm:px-4">
            <p className="text-body-sm text-ink-2" aria-live="polite">
              {page.total === 0
                ? t("web.listing.noItems")
                : richText(t("web.listing.showing", { count: page.total }), {
                    range: (
                      <span className="font-semibold text-ink tabular-nums">
                        {from + 1}–{from + page.items.length}
                      </span>
                    ),
                  })}
            </p>
            <div className="flex items-center gap-2">
              <details className="group lg:hidden">
                <summary
                  className={buttonClass({
                    variant: "secondary",
                    size: "sm",
                    className: "h-10 list-none [&::-webkit-details-marker]:hidden",
                  })}
                >
                  <SlidersHorizontal size={16} aria-hidden />{" "}
                  {active ? t("web.listing.filtersCount", { count: active }) : t("web.listing.filters")}
                </summary>
                <div className="sheet-backdrop fixed inset-0 z-50 bg-ink/40" aria-hidden="true" />
                <div
                  role="group"
                  aria-label={t("web.listing.filters")}
                  className="sheet-panel fixed inset-x-0 bottom-0 z-50 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-lg bg-surface p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-e3"
                >
                  <div className="mb-5 flex items-center justify-between">
                    <p className="text-h3 font-semibold text-ink">{t("web.listing.filters")}</p>
                  </div>
                  <Filters
                    t={t}
                    facets={facets}
                    sp={sp}
                    base={base}
                    hidden={hidden}
                    count={count}
                    total={page.total}
                  />
                </div>
              </details>
              <div className="lg:hidden">
                <SortSelect value={f.sort} options={sortOptions} />
              </div>
              <nav aria-label={t("web.sort.by")} className="hidden items-center gap-1 lg:flex">
                <span className="mr-1 text-body-sm text-ink-3">{t("web.sort.by")}</span>
                {sortOptions.map(([k, label]) => (
                  <Link
                    key={k}
                    href={withParams(base, sp, { sort: k === "relevance" ? null : k })}
                    scroll={false}
                    aria-current={f.sort === k ? "true" : undefined}
                    className={
                      f.sort === k
                        ? "inline-flex h-9 items-center rounded-sm bg-navy-subtle px-2.5 text-body-sm font-semibold text-navy"
                        : "inline-flex h-9 items-center rounded-sm px-2.5 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink"
                    }
                  >
                    {label}
                  </Link>
                ))}
              </nav>
            </div>
          </div>

          {chips.length > 0 ? (
            <ul
              className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2 sm:px-4"
              aria-label={t("web.listing.activeFilters")}
            >
              {chips.map((c) => (
                <li key={c.label}>
                  <Link
                    href={c.href}
                    scroll={false}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-navy-subtle pr-2 pl-3 text-caption font-medium text-navy hover:bg-navy hover:text-white"
                    aria-label={t("web.listing.removeFilter", { label: c.label })}
                  >
                    {c.label} <X size={12} weight="bold" aria-hidden />
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  href={withParams(base, hidden ?? {}, {})}
                  className="inline-flex h-8 items-center px-2 text-caption font-medium text-ink-2 underline hover:text-ink"
                >
                  {t("web.listing.clearAll")}
                </Link>
              </li>
            </ul>
          ) : null}

          <div className="p-1.5 sm:p-2">
            {/* Cards use h3 titles: this keeps the outline h1 → h2 → h3 for screen readers. */}
            <h2 className="sr-only">{t("web.listing.products")}</h2>
            {page.items.length > 0 ? (
              <ProductGrid
                items={page.items}
                eager={4}
                className="md:grid-cols-3 lg:grid-cols-3 xl:grid-cols-4"
              />
            ) : (
              <EmptyState
                title={t("web.listing.nothing")}
                body={typeof empty === "string" ? empty : undefined}
                action={
                  <Link
                    href={withParams(base, hidden ?? {}, {})}
                    className={buttonClass({ variant: "secondary" })}
                  >
                    {t("web.listing.clearFilters")}
                  </Link>
                }
              />
            )}
            {typeof empty !== "string" && page.items.length === 0 ? (
              <div className="pb-8">{empty}</div>
            ) : null}
          </div>

          {pages > 1 ? (
            <nav
              aria-label={t("web.listing.pages")}
              className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-3 py-3 sm:px-4"
            >
              <p className="text-body-sm text-ink-2">
                {t("web.listing.page", { page: pageNo, pages })}
              </p>
              <ul className="flex items-center gap-1">
                {pageNo > 1 ? (
                  <li>
                    <Link
                      href={pageHref(pageNo - 1)}
                      className={buttonClass({
                        variant: "secondary",
                        size: "sm",
                        className: "h-10",
                      })}
                    >
                      <CaretLeft size={14} aria-hidden /> {t("web.listing.previous")}
                    </Link>
                  </li>
                ) : null}
                {Array.from({ length: pages }, (_, i) => i + 1)
                  .filter((n) => n === 1 || n === pages || Math.abs(n - pageNo) <= 1)
                  .map((n) => (
                    <li key={n} className="hidden sm:block">
                      <Link
                        href={pageHref(n)}
                        aria-current={n === pageNo ? "page" : undefined}
                        className={
                          n === pageNo
                            ? "inline-flex size-10 items-center justify-center rounded-sm bg-navy text-body-sm font-semibold text-white"
                            : "inline-flex size-10 items-center justify-center rounded-sm text-body-sm text-ink hover:bg-sunken"
                        }
                      >
                        {n}
                      </Link>
                    </li>
                  ))}
                {page.nextCursor ? (
                  <li>
                    <Link
                      href={withParams(base, sp, { cursor: page.nextCursor })}
                      className={buttonClass({
                        variant: "secondary",
                        size: "sm",
                        className: "h-10",
                      })}
                    >
                      {t("web.listing.next")} <CaretRight size={14} aria-hidden />
                    </Link>
                  </li>
                ) : null}
              </ul>
            </nav>
          ) : null}
        </div>
      </div>
    </div>
  );
}
