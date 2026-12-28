"use client";

/**
 * The interactive pieces of DataTable (components/data-table.tsx): URL-driven filters and sort, selection with a
 * bulk-action bar, J/K row movement, column chooser, compact rows, saved views and export.
 * Module pages normally use only `useTableSelection()` (inside their bulk-action component) and, rarely,
 * `useTableNav()`; DataTable wires the rest.
 */
import { ta } from "@toumun/i18n/admin";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  BookmarkSimple,
  CaretDown,
  Check,
  Columns,
  DownloadSimple,
  FunnelSimple,
  MagnifyingGlass,
  Rows,
  Trash,
  X,
} from "@phosphor-icons/react";
import { Button, cn } from "@toumun/ui-web";
import { BASE_PATH, withBase } from "@/lib/base-path";
import { buildQuery, COLS_COOKIE, DENSITY_COOKIE, PAGE_KEYS, type Params } from "@/lib/table-url";
import { clientApi, errorMessage } from "@/lib/client-api";
import { core, itemsOf, type ExportFormat, type SavedView } from "@/lib/admin-core";
import { Popover } from "./popover";
import { useCan } from "./staff";
import { toast } from "./toast";

/* Shared state ------------------------------------------------------------------- */

interface TableCtx {
  id: string;
  path: string;
  params: Params;
  rowIds: string[];
  selected: Set<string>;
  setSelected: (s: Set<string>) => void;
  pending: boolean;
  /** Change URL params (undefined removes); resets the cursor/page unless `keepPage`. */
  setParams: (change: Params, keepPage?: boolean) => void;
}

const Ctx = createContext<TableCtx | null>(null);
const useTable = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("DataTable pieces must be inside <DataTable>.");
  return c;
};

/** In a bulk-action component: the selected row ids, and `clear()` after the action ran. */
export function useTableSelection() {
  const { selected, setSelected } = useTable();
  return useMemo(
    () => ({ ids: [...selected], count: selected.size, clear: () => setSelected(new Set()) }),
    [selected, setSelected],
  );
}

/** Change the table's URL filters from your own control: `setParams({ status: "paid" })`. */
export function useTableNav() {
  const { setParams, params, pending } = useTable();
  return { setParams, params, pending };
}

function setCookie(name: string, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=${BASE_PATH || "/"}; max-age=31536000; samesite=lax`;
}

/* Provider: selection, URL changes, keyboard, row clicks -------------------------------- */

export function TableProvider({
  id,
  path,
  params,
  rowIds,
  density,
  children,
}: {
  id: string;
  path: string;
  params: Params;
  rowIds: string[];
  density: "comfortable" | "compact";
  children: ReactNode;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);

  // A new page of rows: drop selections that are no longer on screen.
  const key = rowIds.join(",");
  const [lastKey, setLastKey] = useState(key);
  if (key !== lastKey) {
    setLastKey(key);
    const keep = new Set([...selected].filter((s) => rowIds.includes(s)));
    if (keep.size !== selected.size) setSelected(keep);
  }

  const setParams = useCallback(
    (change: Params, keepPage = false) => {
      const reset = keepPage ? {} : Object.fromEntries(PAGE_KEYS.map((k) => [k, undefined]));
      const q = buildQuery(params, { ...reset, ...change });
      start(() => router.replace(q ? `${path}?${q}` : path, { scroll: false }));
    },
    [params, path, router],
  );

  // J/K move between rows, Enter opens, X selects. Only when not typing and no dialog is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
      if (document.querySelector("dialog[open]")) return;
      const el = box.current;
      if (!el || el.offsetParent === null) return;
      const rows = [...el.querySelectorAll<HTMLTableRowElement>("tbody tr[data-row]")];
      if (!rows.length) return;
      const cur = rows.findIndex(
        (r) => r === document.activeElement || r.contains(document.activeElement),
      );
      const k = e.key.toLowerCase();
      if (k === "j" || k === "k") {
        e.preventDefault();
        const next =
          cur < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, cur + (k === "j" ? 1 : -1)));
        rows[next]?.focus();
        rows[next]?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter" && cur >= 0 && document.activeElement === rows[cur]) {
        const href = rows[cur]?.dataset.href;
        if (href) {
          e.preventDefault();
          router.push(href);
        }
      } else if (k === "x" && cur >= 0) {
        const rid = rows[cur]?.dataset.row;
        if (!rid) return;
        e.preventDefault();
        setSelected((s) => {
          const n = new Set(s);
          if (n.has(rid)) n.delete(rid);
          else n.add(rid);
          return n;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // A click anywhere on a row (not on its controls) opens it, like the row's link; Ctrl/⌘-click: new tab.
  // Keyboard users have J/K + Enter and the links inside the row.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (
        t.closest("a,button,input,label,select,textarea,summary,[role=menu],[role=dialog],dialog")
      )
        return;
      if (window.getSelection()?.toString()) return;
      const href = t.closest<HTMLElement>("tbody tr[data-href]")?.dataset.href;
      if (!href) return;
      if (e.metaKey || e.ctrlKey) window.open(`${BASE_PATH}${href}`, "_blank", "noopener");
      else router.push(href);
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [router]);

  // The header sticks unless the table has to scroll sideways (a scroll box can't have a sticky header).
  // The box starts in scroll mode (server HTML too), so a wide table never pushes the page sideways; it switches
  // to "fits" only after measuring, and back as soon as the table or the box changes size. While it scrolls it
  // is a tab stop (keyboard users scroll it with the arrow keys); when it fits it isn't.
  // The scroll box is re-created when the rows come back after an empty result, so it is looked up again then.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let scroller: HTMLElement | null = null;
    const check = () => {
      if (!scroller) return;
      const wide = scroller.scrollWidth > scroller.clientWidth + 1;
      el.dataset.dtScroll = String(wide);
      if (wide) scroller.setAttribute("tabindex", "0");
      else scroller.removeAttribute("tabindex");
    };
    const ro = new ResizeObserver(check);
    const attach = () => {
      const next = el.querySelector<HTMLElement>("[data-dt-scroller]");
      if (next === scroller) return;
      ro.disconnect();
      scroller = next;
      // Until it is measured, a new box scrolls (never overflows the page).
      el.dataset.dtScroll = "true";
      if (!scroller) return;
      ro.observe(scroller);
      const table = scroller.querySelector("table");
      if (table) ro.observe(table);
      check();
    };
    attach();
    const mo = new MutationObserver(attach);
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      ro.disconnect();
    };
  }, []);

  const ctx = useMemo<TableCtx>(
    () => ({ id, path, params, rowIds, selected, setSelected, pending, setParams }),
    [id, path, params, rowIds, selected, pending, setParams],
  );

  return (
    <Ctx.Provider value={ctx}>
      <div
        ref={box}
        data-density={density}
        data-dt-scroll="true"
        className="group/dt max-w-full min-w-0 rounded-md border border-line bg-surface"
      >
        {children}
      </div>
    </Ctx.Provider>
  );
}

/** Dims the rows while new ones load. */
export function TableBodyState({ children }: { children: ReactNode }) {
  const { pending } = useTable();
  return (
    <div
      aria-busy={pending || undefined}
      className={cn("transition-opacity duration-150", pending && "opacity-60")}
    >
      {children}
    </div>
  );
}

/* Selection -------------------------------------------------------------------------- */

const box = "size-[1.125rem] cursor-pointer rounded-xs border-control accent-navy align-middle";

export function SelectAll() {
  const { rowIds, selected, setSelected } = useTable();
  const ref = useRef<HTMLInputElement>(null);
  const all = rowIds.length > 0 && rowIds.every((r) => selected.has(r));
  const some = selected.size > 0 && !all;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className={box}
      checked={all}
      aria-label={ta("admin.table.selectAll")}
      onChange={() => setSelected(all ? new Set() : new Set(rowIds))}
    />
  );
}

export function SelectRow({ id, label }: { id: string; label: string }) {
  const { selected, setSelected } = useTable();
  const on = selected.has(id);
  return (
    <span className="relative inline-flex size-6 items-center justify-center">
      <input
        type="checkbox"
        className={box}
        checked={on}
        aria-label={ta("admin.table.selectRow", { name: label })}
        onChange={() => {
          const n = new Set(selected);
          if (on) n.delete(id);
          else n.add(id);
          setSelected(n);
        }}
      />
    </span>
  );
}

/** Marks the selected row (styling) without re-rendering server cells. */
export function RowSelectedMarker() {
  const { selected, id } = useTable();
  useEffect(() => {
    document
      .querySelectorAll<HTMLElement>(`[data-table="${CSS.escape(id)}"] tbody tr[data-row]`)
      .forEach((tr) => {
        if (selected.has(tr.dataset.row ?? "")) tr.setAttribute("data-selected", "");
        else tr.removeAttribute("data-selected");
      });
  }, [selected, id]);
  return null;
}

/** Floating bar while rows are selected: count, the page's bulk actions, clear. */
export function BulkBar({ children }: { children: ReactNode }) {
  const { selected, setSelected } = useTable();
  if (selected.size === 0) return null;
  return (
    <div
      role="region"
      aria-label={ta("admin.table.selected", { count: selected.size })}
      className="toast-motion max-w-2xl fixed inset-x-3 bottom-3 z-40 mx-auto flex flex-wrap items-center gap-2 rounded-md bg-ink px-3 py-2 text-white shadow-e3 lg:left-72"
    >
      <p className="num px-1 text-body-sm font-semibold" role="status">
        {ta("admin.table.selected", { count: selected.size })}
      </p>
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 [&_button]:max-sm:h-11">
        {children}
      </div>
      <button
        type="button"
        onClick={() => setSelected(new Set())}
        className="inline-flex size-11 items-center justify-center rounded-sm text-white/80 hover:bg-white/10 hover:text-white"
        aria-label={ta("admin.table.clearSelection")}
      >
        <X size={18} aria-hidden />
      </button>
    </div>
  );
}

/* Toolbar: search, filters, sort (phones), views, columns, density, export -------------------- */

export type FilterDef =
  | { type: "select"; key: string; label: string; options: { value: string; label: string }[] }
  | { type: "date-range"; key: string; label: string; fromKey: string; toKey: string }
  | { type: "toggle"; key: string; label: string; value?: string };

export interface ColumnInfo {
  key: string;
  header: string;
  hideable: boolean;
  visible: boolean;
}

const pill =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-body-sm font-medium ring-1 ring-inset transition-colors";

export function TableSearch({ param, placeholder }: { param: string; placeholder: string }) {
  const { params, setParams, pending } = useTable();
  const id = useId();
  const [v, setV] = useState(params[param] ?? "");
  const [lastParam, setLastParam] = useState(params[param]);
  if (params[param] !== lastParam) {
    setLastParam(params[param]);
    setV(params[param] ?? "");
  }
  const timer = useRef<number | undefined>(undefined);
  return (
    <form
      role="search"
      className="md:max-w-sm relative min-w-0 basis-full md:flex-1 md:basis-auto"
      onSubmit={(e) => {
        e.preventDefault();
        window.clearTimeout(timer.current);
        setParams({ [param]: v.trim() || undefined });
      }}
    >
      <label htmlFor={id} className="sr-only">
        {placeholder}
      </label>
      <MagnifyingGlass
        size={16}
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 left-3 -mt-2 text-ink-3",
          pending && "animate-pulse",
        )}
      />
      <input
        id={id}
        type="search"
        value={v}
        autoComplete="off"
        placeholder={placeholder}
        onChange={(e) => {
          const next = e.target.value;
          setV(next);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(
            () => setParams({ [param]: next.trim() || undefined }),
            350,
          );
        }}
        className="h-10 w-full rounded-sm border border-line bg-surface pr-3 pl-9 text-body-sm text-ink placeholder:text-ink-3 hover:border-control"
      />
    </form>
  );
}

function SelectFilter({ f }: { f: Extract<FilterDef, { type: "select" }> }) {
  const { params, setParams } = useTable();
  const cur = params[f.key];
  const curLabel = f.options.find((o) => o.value === cur)?.label;
  return (
    <Popover
      label={ta("admin.table.filterBy", { name: f.label })}
      align="start"
      role="dialog"
      triggerClassName={cn(
        pill,
        "border-0",
        cur
          ? "bg-navy-subtle text-navy ring-navy/25"
          : "bg-surface text-ink-2 ring-line hover:ring-control",
      )}
      trigger={
        <>
          <span>{f.label}</span>
          {curLabel ? <span className="max-w-32 truncate font-semibold">: {curLabel}</span> : null}
          <CaretDown size={12} aria-hidden />
        </>
      }
      panelClassName="w-64 max-h-80 overflow-y-auto"
    >
      {(close) => (
        <fieldset>
          <legend className="sr-only">{f.label}</legend>
          {[{ value: "", label: ta("admin.table.any") }, ...f.options].map((o) => {
            const on = (cur ?? "") === o.value;
            return (
              <label
                key={o.value || "any"}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-sm px-2.5 text-body-sm hover:bg-sunken",
                  on && "font-medium text-navy",
                )}
              >
                <input
                  type="radio"
                  name={`f-${f.key}`}
                  className="size-4 accent-navy"
                  checked={on}
                  onChange={() => {
                    setParams({ [f.key]: o.value || undefined });
                    close();
                  }}
                />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {on ? <Check size={14} aria-hidden /> : null}
              </label>
            );
          })}
        </fieldset>
      )}
    </Popover>
  );
}

function DateFilter({ f }: { f: Extract<FilterDef, { type: "date-range" }> }) {
  const { params, setParams } = useTable();
  const from = params[f.fromKey];
  const to = params[f.toKey];
  const id = useId();
  const on = Boolean(from || to);
  return (
    <Popover
      label={ta("admin.table.filterBy", { name: f.label })}
      align="start"
      triggerClassName={cn(
        pill,
        "border-0",
        on
          ? "bg-navy-subtle text-navy ring-navy/25"
          : "bg-surface text-ink-2 ring-line hover:ring-control",
      )}
      trigger={
        <>
          <span>{f.label}</span>
          {on ? (
            <span className="num font-semibold">
              : {from ?? "…"} – {to ?? "…"}
            </span>
          ) : null}
          <CaretDown size={12} aria-hidden />
        </>
      }
      panelClassName="w-72 p-3"
    >
      {(close) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget);
            setParams({
              [f.fromKey]: String(d.get("from") || "") || undefined,
              [f.toKey]: String(d.get("to") || "") || undefined,
            });
            close();
          }}
          className="flex flex-col gap-3"
        >
          <div className="grid grid-cols-2 gap-2">
            <label htmlFor={`${id}-f`} className="text-caption text-ink-3">
              {ta("admin.table.from")}
              <input
                id={`${id}-f`}
                name="from"
                type="date"
                defaultValue={from}
                className="mt-1 h-10 w-full rounded-sm border border-control px-2 text-body-sm text-ink"
              />
            </label>
            <label htmlFor={`${id}-t`} className="text-caption text-ink-3">
              {ta("admin.table.to")}
              <input
                id={`${id}-t`}
                name="to"
                type="date"
                defaultValue={to}
                className="mt-1 h-10 w-full rounded-sm border border-control px-2 text-body-sm text-ink"
              />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            {on ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setParams({ [f.fromKey]: undefined, [f.toKey]: undefined });
                  close();
                }}
              >
                {ta("admin.common.clear")}
              </Button>
            ) : null}
            <Button type="submit" size="sm">
              {ta("admin.common.apply")}
            </Button>
          </div>
        </form>
      )}
    </Popover>
  );
}

function ToggleFilter({ f }: { f: Extract<FilterDef, { type: "toggle" }> }) {
  const { params, setParams } = useTable();
  const value = f.value ?? "1";
  const on = params[f.key] === value;
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => setParams({ [f.key]: on ? undefined : value })}
      className={cn(
        pill,
        on
          ? "bg-navy-subtle text-navy ring-navy/25"
          : "bg-surface text-ink-2 ring-line hover:ring-control",
      )}
    >
      {on ? <Check size={14} aria-hidden /> : null}
      {f.label}
    </button>
  );
}

export function TableFilters({ filters }: { filters: FilterDef[] }) {
  const { params, setParams } = useTable();
  const keys = filters.flatMap((f) => (f.type === "date-range" ? [f.fromKey, f.toKey] : [f.key]));
  const active = keys.some((k) => params[k]);
  if (!filters.length) return null;
  return (
    <div
      role="group"
      aria-label={ta("admin.table.filters")}
      className="-mx-4 flex scrollbar-none items-center gap-2 overflow-x-auto px-4 py-0.5 md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
    >
      <FunnelSimple size={16} aria-hidden className="hidden shrink-0 text-ink-3 md:block" />
      {filters.map((f) =>
        f.type === "select" ? (
          <SelectFilter key={f.key} f={f} />
        ) : f.type === "date-range" ? (
          <DateFilter key={f.key} f={f} />
        ) : (
          <ToggleFilter key={f.key} f={f} />
        ),
      )}
      {active ? (
        <button
          type="button"
          onClick={() => setParams(Object.fromEntries(keys.map((k) => [k, undefined])))}
          className="inline-flex h-9 shrink-0 items-center rounded-sm px-2 text-body-sm font-medium text-navy hover:underline"
        >
          {ta("admin.table.clearFilters")}
        </button>
      ) : null}
    </div>
  );
}

/** Phones have no header row to click, so sorting is a select there. */
export function MobileSort({ columns }: { columns: { key: string; header: string }[] }) {
  const { params, setParams } = useTable();
  const id = useId();
  if (!columns.length) return null;
  const cur = params.sort ? `${params.sort}:${params.dir === "asc" ? "asc" : "desc"}` : "";
  return (
    <div className="mr-auto min-w-0 flex-1 md:hidden">
      <label htmlFor={id} className="sr-only">
        {ta("admin.table.sort")}
      </label>
      <select
        id={id}
        value={cur}
        onChange={(e) => {
          const [sort, dir] = e.target.value.split(":");
          setParams({ sort: sort || undefined, dir: sort ? dir : undefined });
        }}
        className="h-10 w-full max-w-56 rounded-sm border border-line bg-surface px-2 text-body-sm text-ink-2"
      >
        <option value="">{ta("admin.table.sortDefault")}</option>
        {columns.flatMap((c) => [
          <option key={`${c.key}:desc`} value={`${c.key}:desc`}>
            {c.header} ↓
          </option>,
          <option key={`${c.key}:asc`} value={`${c.key}:asc`}>
            {c.header} ↑
          </option>,
        ])}
      </select>
    </div>
  );
}

const tool =
  "h-10 gap-1.5 px-3 max-sm:w-10 max-sm:justify-center max-sm:px-0 [&>.label]:max-sm:sr-only";

export function ColumnChooser({ columns }: { columns: ColumnInfo[] }) {
  const { id } = useTable();
  const [shown, setShown] = useState(
    () => new Set(columns.filter((c) => c.visible).map((c) => c.key)),
  );
  const hideable = columns.filter((c) => c.hideable);
  if (!hideable.length) return null;
  const apply = (next: Set<string>) => {
    setShown(next);
    const hidden = columns.filter((c) => c.hideable && !next.has(c.key)).map((c) => c.key);
    setCookie(COLS_COOKIE(id), hidden.length ? hidden.join(".") : "-");
    // Instant: toggle the cells already on screen; the server renders the same from the cookie next time.
    document
      .querySelectorAll<HTMLElement>(`[data-table="${CSS.escape(id)}"] [data-col]`)
      .forEach((el) => {
        el.hidden = !next.has(el.dataset.col ?? "");
      });
  };
  return (
    <Popover
      label={ta("admin.table.columnsTitle")}
      triggerClassName={tool}
      trigger={
        <>
          <Columns size={16} aria-hidden />
          <span className="label">{ta("admin.table.columns")}</span>
        </>
      }
      panelClassName="w-64"
    >
      {() => (
        <fieldset className="p-1">
          <legend className="px-2 pt-1 pb-1.5 text-caption font-medium text-ink-3">
            {ta("admin.table.columnsTitle")}
          </legend>
          {hideable.map((c) => (
            <label
              key={c.key}
              className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-sm px-2 text-body-sm hover:bg-sunken"
            >
              <input
                type="checkbox"
                className="size-4 accent-navy"
                checked={shown.has(c.key)}
                onChange={() => {
                  const n = new Set(shown);
                  if (n.has(c.key)) n.delete(c.key);
                  else n.add(c.key);
                  apply(n);
                }}
              />
              {c.header}
            </label>
          ))}
        </fieldset>
      )}
    </Popover>
  );
}

export function DensityToggle({ initial }: { initial: "comfortable" | "compact" }) {
  const [compact, setCompact] = useState(initial === "compact");
  return (
    <button
      type="button"
      aria-pressed={compact}
      onClick={() => {
        const next = !compact;
        setCompact(next);
        setCookie(DENSITY_COOKIE, next ? "compact" : "comfortable");
        document
          .querySelectorAll<HTMLElement>("[data-density]")
          .forEach((el) => (el.dataset.density = next ? "compact" : "comfortable"));
      }}
      className={cn(
        "inline-flex items-center rounded-sm border border-line bg-surface text-body-sm font-medium text-ink-2 transition-colors hover:border-control hover:text-ink aria-pressed:border-navy/40 aria-pressed:bg-navy-subtle aria-pressed:text-navy",
        tool,
      )}
    >
      <Rows size={16} aria-hidden />
      <span className="label">{ta("admin.table.compact")}</span>
    </button>
  );
}

export function SavedViews() {
  return (
    <Popover
      label={ta("admin.table.views")}
      triggerClassName={tool}
      trigger={
        <>
          <BookmarkSimple size={16} aria-hidden />
          <span className="label">{ta("admin.table.views")}</span>
        </>
      }
      panelClassName="w-80"
    >
      {(close) => <ViewsPanel close={close} />}
    </Popover>
  );
}

function ViewsPanel({ close }: { close: () => void }) {
  const { id, path, params } = useTable();
  const router = useRouter();
  const [views, setViews] = useState<SavedView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameId = useId();
  const query = buildQuery(params, Object.fromEntries(PAGE_KEYS.map((k) => [k, undefined])));

  const load = useCallback(async () => {
    try {
      setViews(itemsOf(await core(clientApi).savedViews.list({ page: id })));
      setFailed(false);
    } catch {
      setFailed(true);
      setViews([]);
    }
  }, [id]);

  useEffect(() => {
    let live = true;
    core(clientApi)
      .savedViews.list({ page: id })
      .then((r) => live && setViews(itemsOf(r)))
      .catch(() => {
        if (!live) return;
        setFailed(true);
        setViews([]);
      });
    return () => {
      live = false;
    };
  }, [id]);

  return (
    <div>
      {views === null ? (
        <div className="flex flex-col gap-2 p-2" aria-busy="true">
          <div className="skeleton h-4 w-2/3 rounded-xs" />
          <div className="skeleton h-4 w-1/2 rounded-xs" />
        </div>
      ) : failed ? (
        <p className="p-2.5 text-body-sm text-ink-3">{ta("admin.table.viewsFailed")}</p>
      ) : views.length === 0 ? (
        <p className="p-2.5 text-body-sm text-ink-2">{ta("admin.table.viewsEmpty")}</p>
      ) : (
        <ul className="max-h-64 overflow-y-auto">
          {views.map((v) => (
            <li key={v.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  close();
                  router.push(v.query ? `${path}?${v.query}` : path);
                }}
                aria-current={v.query === query ? "true" : undefined}
                className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-sm px-2.5 text-left text-body-sm hover:bg-sunken aria-[current]:font-semibold aria-[current]:text-navy"
              >
                <span className="truncate">{v.name}</span>
              </button>
              <button
                type="button"
                aria-label={ta("admin.table.viewDelete", { name: v.name })}
                onClick={async () => {
                  try {
                    await core(clientApi).savedViews.remove({ id: v.id });
                    setViews((all) => (all ?? []).filter((x) => x.id !== v.id));
                    toast(ta("admin.table.viewDeleted"));
                  } catch (e) {
                    toast(errorMessage(e), "error");
                  }
                }}
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-sm text-ink-3 hover:bg-danger-subtle hover:text-danger"
              >
                <Trash size={16} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-1.5 border-t border-line p-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const name = String(new FormData(form).get("name") ?? "").trim();
          if (!name) return;
          setBusy(true);
          try {
            await core(clientApi).savedViews.save({ page: id, name, query });
            form.reset();
            toast(ta("admin.table.viewSaved"));
            await load();
          } catch (err) {
            toast(errorMessage(err), "error");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor={nameId} className="text-caption font-medium text-ink-2">
          {ta("admin.table.viewSave")}
        </label>
        <div className="mt-1 flex gap-2">
          <input
            id={nameId}
            name="name"
            required
            maxLength={60}
            placeholder={ta("admin.table.viewName")}
            aria-describedby={`${nameId}-h`}
            className="h-10 min-w-0 flex-1 rounded-sm border border-control px-2.5 text-body-sm"
          />
          <Button type="submit" size="sm" loading={busy} className="h-10">
            {ta("admin.common.save")}
          </Button>
        </div>
        <p id={`${nameId}-h`} className="mt-1 text-caption text-ink-3">
          {ta("admin.table.viewNameHint")}
        </p>
      </form>
    </div>
  );
}

const FORMATS: { f: ExportFormat; label: Parameters<typeof ta>[0] }[] = [
  { f: "csv", label: "admin.table.exportCsv" },
  { f: "xlsx", label: "admin.table.exportXlsx" },
  { f: "pdf", label: "admin.table.exportPdf" },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The API gives a short-lived API path; the panel's /exports/file route fetches it with the staff cookies. */
async function downloadExport(id: string) {
  const { url } = await core(clientApi).exports.download({ id });
  window.location.assign(withBase(`/exports/file?u=${encodeURIComponent(url)}`));
}

export function ExportMenu({ kind }: { kind: string }) {
  const { params } = useTable();
  const allowed = useCan("exports.create");
  const [busy, setBusy] = useState(false);
  if (!allowed) return null;
  const run = async (format: ExportFormat) => {
    setBusy(true);
    try {
      const clean = Object.fromEntries(
        Object.entries(params).filter(([k, v]) => v && !PAGE_KEYS.includes(k)),
      );
      const job = await core(clientApi).exports.create({ kind, format, params: clean });
      toast(ta("admin.table.exportStarted"));
      // Small exports finish in seconds: wait a little, then download. Bigger ones stay listed in Reports.
      for (let i = 0; i < 20; i++) {
        await sleep(1500);
        const list = itemsOf(await core(clientApi).exports.list({}));
        const mine = list.find((x) => x.id === job.id);
        if (mine?.status === "ready") {
          toast(ta("admin.table.exportReady"));
          return await downloadExport(job.id);
        }
        if (mine && (mine.status === "failed" || mine.status === "expired"))
          throw new Error(mine.error ?? ta("admin.errors.generic"));
      }
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover
      label={ta("admin.table.export")}
      triggerClassName={cn(tool, busy && "opacity-70")}
      trigger={
        <>
          <DownloadSimple size={16} aria-hidden className={busy ? "animate-bounce" : undefined} />
          <span className="label">{ta("admin.table.export")}</span>
        </>
      }
      panelClassName="w-60"
    >
      {(close) => (
        <ExportPanel
          kind={kind}
          busy={busy}
          onPick={(f) => {
            close();
            void run(f);
          }}
        />
      )}
    </Popover>
  );
}

/** The formats this list can be downloaded in (admin.exports.kinds), or why it can't. */
function ExportPanel({
  kind,
  busy,
  onPick,
}: {
  kind: string;
  busy: boolean;
  onPick: (f: ExportFormat) => void;
}) {
  const [formats, setFormats] = useState<ExportFormat[] | null>(null);
  useEffect(() => {
    let live = true;
    core(clientApi)
      .exports.kinds({})
      .then((all) => live && setFormats(all.find((k) => k.kind === kind)?.formats ?? []))
      .catch(() => live && setFormats([]));
    return () => {
      live = false;
    };
  }, [kind]);
  return (
    <div>
      {formats === null ? (
        <div className="flex flex-col gap-2 p-2" aria-busy="true">
          <div className="skeleton h-4 w-2/3 rounded-xs" />
          <div className="skeleton h-4 w-1/2 rounded-xs" />
        </div>
      ) : formats.length === 0 ? (
        <p className="p-2.5 text-body-sm text-ink-2">{ta("admin.table.exportUnavailable")}</p>
      ) : (
        FORMATS.filter((x) => formats.includes(x.f)).map((x) => (
          <button
            key={x.f}
            type="button"
            disabled={busy}
            onClick={() => onPick(x.f)}
            className="flex min-h-11 w-full items-center rounded-sm px-2.5 text-left text-body-sm hover:bg-sunken disabled:cursor-not-allowed disabled:text-ink-3 disabled:hover:bg-transparent"
          >
            {ta(x.label)}
          </button>
        ))
      )}
      <p className="border-t border-line px-2.5 pt-2 pb-1 text-caption text-ink-3">
        {ta("admin.table.exportLogged")}
      </p>
    </div>
  );
}
