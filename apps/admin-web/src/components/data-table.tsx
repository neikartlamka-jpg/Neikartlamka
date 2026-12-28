/**
 * DataTable: the index table for every admin list (Polaris-style). Server component: fetch in the page, pass
 * rows here; the interactive bits are small client pieces (data-table-client.tsx).
 *
 * What you get: sticky header, right-aligned tabular numbers, filters + sort + search in the URL (shareable,
 * back button works), saved views, column chooser, "Compact rows", bulk select with a floating action bar,
 * cursor or page pagination, export (CSV / Excel / PDF via admin.exports), J/K to move rows + Enter to open
 * + X to select, a click anywhere on a row opens it, stacked cards below md with the same actions, an empty
 * state that says what to do next, and `DataTableSkeleton` for loading.tsx.
 *
 *   // app/(admin)/payouts/page.tsx
 *   export default async function Page({ searchParams }: PageProps<"/money/payouts">) {
 *     const params = tableParams(await searchParams);
 *     const r = await core(await userApi()).… ({ status: params.status, cursor: params.cursor, sort: params.sort });
 *     return (
 *       <DataTable
 *         id="payouts" caption="Payouts" path="/money/payouts" params={params}
 *         search={{ placeholder: "Shop or payout number" }}
 *         filters={[{ type: "select", key: "status", label: "Status", options: [...] },
 *                   { type: "date-range", key: "date", label: "Date", fromKey: "from", toKey: "to" }]}
 *         columns={[
 *           { key: "shop", header: "Shop", primary: true },
 *           { key: "amount", header: "Amount", numeric: true, sortable: true },
 *           { key: "utr", header: "Bank reference", hidden: true },
 *           { key: "actions", header: "Actions", card: "full", hideable: false },
 *         ]}
 *         rows={r.items.map((p) => ({ id: p.id, href: `/money/payouts/${p.id}`, label: p.shopName,
 *           cells: { shop: p.shopName, amount: money(p.amountPaise), utr: p.utr, actions: <PayoutActions id={p.id} /> } }))}
 *         bulkActions={<PayoutBulkActions />}   // "use client"; useTableSelection() from "@/components/data-table-client"
 *         pagination={{ next: r.nextCursor, prev: r.prevCursor }}
 *         exportKind="payouts"
 *         empty={{ title: "No payouts yet", body: "Payouts appear here every Monday once shops have delivered orders." }}
 *       />
 *     );
 *   }
 *
 * Cells are any server-rendered nodes; don't give elements inside cells an `id` (rows can repeat).
 * The `primary` column should contain the row's link text (the row itself navigates to `href`).
 */
import { ta } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import Link from "next/link";
import { CaretDown, CaretLeft, CaretRight, CaretUp, CaretUpDown } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";
import {
  BulkBar,
  ColumnChooser,
  DensityToggle,
  ExportMenu,
  MobileSort,
  RowSelectedMarker,
  SavedViews,
  SelectAll,
  SelectRow,
  TableBodyState,
  TableFilters,
  TableProvider,
  TableSearch,
  type FilterDef,
} from "./data-table-client";
import { buildQuery, COLS_COOKIE, DENSITY_COOKIE, PAGE_KEYS } from "@/lib/table-url";
import { Empty, Pagination } from "./ui";

// Client components (bulk actions) import `useTableSelection` / `useTableNav` from "./data-table-client".
export type { FilterDef } from "./data-table-client";

export interface Column {
  key: string;
  header: string;
  /** Right-aligned, tabular figures (money, counts, dates in columns). */
  numeric?: boolean;
  align?: "left" | "right" | "center";
  sortable?: boolean;
  /** Starts hidden (staff can show it from "Columns"). */
  hidden?: boolean;
  /** Can be hidden from "Columns" (default true, except the primary column). */
  hideable?: boolean;
  /** The row's title (and, on phones, the card title). Exactly one column. */
  primary?: boolean;
  /** On phone cards: "full" = its own full-width line without a label (actions); "hide" = left out. */
  card?: "full" | "hide";
  /** CSS width, e.g. "8rem" or "1%". */
  width?: string;
  /** Hide the header text visually (e.g. an actions column). */
  srOnlyHeader?: boolean;
}

export interface Row {
  id: string;
  /** Where the row opens. */
  href?: string;
  cells: Record<string, ReactNode>;
  /** Name for "Select …" (screen readers). Defaults to the id. */
  label?: string;
  /** A coloured edge for rows that need attention. */
  tone?: "danger" | "warning";
}

export type Pagination =
  | { next?: string | null; prev?: string | null; param?: string }
  | { page: number; pageSize: number; total: number };

type RawParams = Record<string, string | string[] | undefined>;

/** Page searchParams → flat strings (first value wins). */
export function tableParams(sp: RawParams): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v || undefined]),
  );
}

/** The current sort from the URL, checked against the columns that allow it. */
export function tableSort(params: Record<string, string | undefined>, allowed: readonly string[]) {
  const sort = params.sort && allowed.includes(params.sort) ? params.sort : undefined;
  return { sort, dir: (params.dir === "asc" ? "asc" : "desc") as "asc" | "desc" };
}

export async function DataTable({
  id,
  caption,
  path,
  params,
  columns,
  rows,
  search,
  filters = [],
  tabs,
  toolbar,
  bulkActions,
  pagination,
  exportKind,
  views = true,
  empty,
  emptyFiltered,
}: {
  /** Stable name for this table: saved views and column choices are stored under it. */
  id: string;
  caption: string;
  /** The page path without the base path, e.g. "/orders". */
  path: string;
  params: Record<string, string | undefined>;
  columns: Column[];
  rows: Row[];
  search?: { placeholder: string; param?: string };
  filters?: FilterDef[];
  /** Status tabs above the toolbar (FilterTabs from ui.tsx). */
  tabs?: ReactNode;
  /** Extra controls at the end of the toolbar. */
  toolbar?: ReactNode;
  /** Client component(s) that act on `useTableSelection().ids`. Turns on row checkboxes. */
  bulkActions?: ReactNode;
  pagination?: Pagination;
  /** Turns on Export (needs exports.create). */
  exportKind?: string;
  views?: boolean;
  /** First-time empty state: say what happens next. */
  empty: { title: string; body?: string; action?: ReactNode; icon?: ReactNode };
  /** When filters hide everything. Default: "Nothing matches these filters" + clear. */
  emptyFiltered?: { title: string; body?: string };
}) {
  const jar = await cookies();
  const density = jar.get(DENSITY_COOKIE)?.value === "compact" ? "compact" : "comfortable";
  const colCookie = jar.get(COLS_COOKIE(id))?.value;
  const hiddenByUser = colCookie ? new Set(decodeURIComponent(colCookie).split(".")) : null;
  const visible = (c: Column) =>
    c.primary || c.hideable === false ? true : hiddenByUser ? !hiddenByUser.has(c.key) : !c.hidden;

  const selectable = Boolean(bulkActions);
  const filterKeys = [
    ...(search ? [search.param ?? "q"] : []),
    ...filters.flatMap((f) => (f.type === "date-range" ? [f.fromKey, f.toKey] : [f.key])),
  ];
  const filtered = filterKeys.some((k) => params[k]);
  const { sort, dir } = tableSort(
    params,
    columns.filter((c) => c.sortable).map((c) => c.key),
  );
  const sortHref = (key: string) => {
    const nextDir = sort === key ? (dir === "desc" ? "asc" : "desc") : "desc";
    const q = buildQuery(params, {
      sort: key,
      dir: nextDir,
      ...Object.fromEntries(PAGE_KEYS.map((k) => [k, undefined])),
    });
    return `${path}?${q}`;
  };
  const align = (c: Column) => c.align ?? (c.numeric ? "right" : "left");

  return (
    <TableProvider
      id={id}
      path={path}
      params={params}
      rowIds={rows.map((r) => r.id)}
      density={density}
    >
      {tabs ? <div className="px-4 pt-1 md:px-4">{tabs}</div> : null}
      <div className="flex flex-col gap-2.5 border-b border-line px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {search ? (
            <TableSearch param={search.param ?? "q"} placeholder={search.placeholder} />
          ) : (
            <div className="hidden flex-1 md:block" />
          )}
          <div className="flex shrink-0 items-center gap-1.5 max-md:w-full md:ml-auto">
            <MobileSort
              columns={columns
                .filter((c) => c.sortable)
                .map((c) => ({ key: c.key, header: c.header }))}
            />
            {views ? <SavedViews /> : null}
            <ColumnChooser
              columns={columns.map((c) => ({
                key: c.key,
                header: c.header,
                hideable: !c.primary && c.hideable !== false,
                visible: visible(c),
              }))}
            />
            <span className="hidden md:contents">
              <DensityToggle initial={density} />
            </span>
            {exportKind ? <ExportMenu kind={exportKind} /> : null}
            {toolbar}
          </div>
        </div>
        {filters.length ? <TableFilters filters={filters} /> : null}
      </div>

      <TableBodyState>
        {rows.length === 0 ? (
          filtered ? (
            <Empty
              title={emptyFiltered?.title ?? ta("admin.table.noMatchTitle")}
              body={emptyFiltered?.body ?? ta("admin.common.tryAnotherFilter")}
              action={
                <Link
                  href={(() => {
                    const q = buildQuery(
                      params,
                      Object.fromEntries([...filterKeys, ...PAGE_KEYS].map((k) => [k, undefined])),
                    );
                    return q ? `${path}?${q}` : path;
                  })()}
                  className="inline-flex h-11 items-center rounded-sm border border-control px-4 text-body font-medium text-ink hover:border-ink hover:bg-sunken"
                >
                  {ta("admin.table.clearFilters")}
                </Link>
              }
            />
          ) : (
            <Empty title={empty.title} body={empty.body} action={empty.action} icon={empty.icon} />
          )
        ) : (
          <div
            data-dt-scroller
            // The table scrolls sideways inside this box, never the page. It starts as a scroll box (also before
            // the page's script runs); TableProvider lets it overflow visibly only once it has measured that the
            // table fits, so the header can stick under the top bar. A labelled region, focusable while it
            // scrolls, so keyboard users can scroll it with the arrow keys (TableProvider sets the tabindex).
            // relative: screen-reader-only text in the header cells stays inside the scroll box when it scrolls.
            role="region"
            aria-label={caption}
            // A region that scrolls must be reachable by keyboard (axe scrollable-region-focusable, WCAG 2.1.1).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="relative max-w-full overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-navy md:[[data-dt-scroll=false]_&]:overflow-visible"
          >
            <table className="dt-table" data-table={id}>
              <caption className="sr-only">{caption}</caption>
              <thead>
                <tr>
                  {selectable ? (
                    <th scope="col" style={{ width: "1%" }}>
                      <SelectAll />
                    </th>
                  ) : null}
                  {columns.map((c) => {
                    const on = sort === c.key;
                    return (
                      <th
                        key={c.key}
                        scope="col"
                        data-col={c.key}
                        data-align={align(c)}
                        hidden={!visible(c)}
                        style={c.width ? { width: c.width } : undefined}
                        aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : undefined}
                      >
                        {c.sortable ? (
                          <Link
                            href={sortHref(c.key)}
                            scroll={false}
                            className={cn(
                              "-mx-1.5 inline-flex h-8 items-center gap-1 rounded-xs px-1.5 hover:bg-sunken hover:text-ink",
                              on && "text-ink",
                            )}
                          >
                            {c.header}
                            {on ? (
                              dir === "asc" ? (
                                <CaretUp size={12} weight="bold" aria-hidden />
                              ) : (
                                <CaretDown size={12} weight="bold" aria-hidden />
                              )
                            ) : (
                              <CaretUpDown size={12} aria-hidden className="opacity-50" />
                            )}
                            <span className="sr-only">
                              {on
                                ? `, ${ta(dir === "asc" ? "admin.table.sortedAsc" : "admin.table.sortedDesc")}`
                                : `, ${ta("admin.table.sortBy", { name: c.header })}`}
                            </span>
                          </Link>
                        ) : c.srOnlyHeader ? (
                          <span className="sr-only">{c.header}</span>
                        ) : (
                          c.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    data-row={r.id}
                    data-href={r.href}
                    data-tone={r.tone}
                    data-has-select={selectable ? "" : undefined}
                    tabIndex={-1}
                  >
                    {selectable ? (
                      <td data-select="">
                        <div className="dt-cell">
                          <SelectRow id={r.id} label={r.label ?? r.id} />
                        </div>
                      </td>
                    ) : null}
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        data-col={c.key}
                        data-align={align(c)}
                        data-label={c.primary || c.card === "full" ? undefined : c.header}
                        data-primary={c.primary ? "" : undefined}
                        data-card={c.card}
                        hidden={!visible(c)}
                      >
                        <div className="dt-cell">
                          {r.cells[c.key] ?? <span className="text-ink-3">—</span>}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </TableBodyState>

      {pagination ? (
        <TablePaging path={path} params={params} p={pagination} count={rows.length} />
      ) : null}
      {selectable ? (
        <>
          <RowSelectedMarker />
          <BulkBar>{bulkActions}</BulkBar>
        </>
      ) : null}
    </TableProvider>
  );
}

function TablePaging({
  path,
  params,
  p,
  count,
}: {
  path: string;
  params: Record<string, string | undefined>;
  p: Pagination;
  count: number;
}) {
  if ("page" in p)
    return (
      <Pagination
        page={p.page}
        pageSize={p.pageSize}
        total={p.total}
        hrefFor={(page) => {
          const q = buildQuery(params, { page: page > 1 ? String(page) : undefined });
          return q ? `${path}?${q}` : path;
        }}
      />
    );
  const param = p.param ?? "cursor";
  if (!p.next && !p.prev && !params[param]) return null;
  const href = (cursor: string | null | undefined) => {
    const q = buildQuery(params, { [param]: cursor ?? undefined });
    return q ? `${path}?${q}` : path;
  };
  const btn =
    "inline-flex h-10 items-center gap-1.5 rounded-sm border border-line bg-surface px-3 text-body-sm font-medium text-ink-2 hover:border-control hover:text-ink";
  // Dimmed but still readable (axe colour contrast): no opacity on the text.
  const off = "pointer-events-none bg-sunken text-ink-3";
  // No `prev` from the API but we're past the first page: "Previous" goes back to the start.
  const prevHref = p.prev ? href(p.prev) : params[param] ? href(null) : null;
  return (
    <nav
      aria-label={ta("admin.table.paging")}
      className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5"
    >
      <span className="num text-caption text-ink-3">{ta("admin.table.showing", { count })}</span>
      <div className="flex gap-2">
        {prevHref ? (
          <Link href={prevHref} className={btn} scroll={false}>
            <CaretLeft size={14} aria-hidden />
            {ta("admin.table.prev")}
          </Link>
        ) : (
          <span className={cn(btn, off)} aria-hidden="true">
            <CaretLeft size={14} />
            {ta("admin.table.prev")}
          </span>
        )}
        {p.next ? (
          <Link href={href(p.next)} className={btn} scroll={false}>
            {ta("admin.table.next")}
            <CaretRight size={14} aria-hidden />
          </Link>
        ) : (
          <span className={cn(btn, off)} aria-hidden="true">
            {ta("admin.table.next")}
            <CaretRight size={14} />
          </span>
        )}
      </div>
    </nav>
  );
}

/** For a list page's loading.tsx: the same frame as DataTable, so nothing jumps when rows arrive. */
export function DataTableSkeleton({ rows = 8, title = true }: { rows?: number; title?: boolean }) {
  const bar = "skeleton rounded-xs";
  return (
    <div role="status" aria-label={ta("admin.common.loading")} className="skeleton-delay">
      {title ? (
        <>
          <div className={`${bar} mb-2 h-7 w-52`} />
          <div className={`${bar} mb-6 h-4 w-96 max-w-full`} />
        </>
      ) : null}
      <div className="overflow-hidden rounded-md border border-line bg-surface">
        <div className="flex gap-2 border-b border-line px-4 py-3">
          <div className={`${bar} max-w-sm h-10 flex-1`} />
          <div className={`${bar} ml-auto h-10 w-24`} />
        </div>
        <div className="bg-head h-10 border-b border-line max-md:hidden" />
        {Array.from({ length: rows }, (_, i) => (
          <div
            key={i}
            className="flex items-center gap-4 border-b border-line px-4 py-3.5 last:border-0"
          >
            <div className={`${bar} h-4 w-28`} />
            <div className={`${bar} h-4 flex-1`} style={{ maxWidth: `${40 + ((i * 13) % 35)}%` }} />
            <div className={`${bar} ml-auto h-4 w-16`} />
          </div>
        ))}
      </div>
      <span className="sr-only">{ta("admin.common.loadingEllipsis")}</span>
    </div>
  );
}
