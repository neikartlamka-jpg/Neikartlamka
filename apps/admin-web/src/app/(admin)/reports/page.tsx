import { adminMessages, ta, type AdminKey } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { ArrowSquareOut, CaretDown, ChartLineUp, Timer } from "@phosphor-icons/react/ssr";
import {
  REPORT_IDS,
  REPORT_MAX_DAYS,
  type ExportRow,
  type ReportId,
  type ReportResult,
} from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { ReportChart } from "@/components/reports-chart";
import { DownloadAgain, RefreshWhileMaking, ReportDownload } from "@/components/reports-download";
import { Empty, PageHeader, Panel } from "@/components/ui";
import { core, itemsOf } from "@/lib/admin-core";
import { dateTime, money, moneyShort } from "@/lib/format";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.reports.title") };

/* Report list and period ------------------------------------------------------------------------------------- */

const GROUPS: { id: "sales" | "orders" | "customers" | "shops" | "own"; reports: ReportId[] }[] = [
  {
    id: "sales",
    reports: [
      "sales_by_day",
      "sales_by_category",
      "sales_by_seller",
      "sales_by_locality",
      "top_products",
      "payment_mix",
    ],
  },
  { id: "orders", reports: ["orders_funnel", "cancellations"] },
  { id: "customers", reports: ["customers"] },
  {
    id: "shops",
    reports: ["seller_performance", "commission_by_seller", "commission_by_category"],
  },
  { id: "own", reports: ["own_store"] },
];

const has = (k: string): k is AdminKey => k in adminMessages;
const titleOf = (r: ReportId) => ta(`admin.reports.r.${r}.title` as AdminKey);
const descOf = (r: ReportId) => ta(`admin.reports.r.${r}.desc` as AdminKey);
/** A report's own heading for a column ("Share of orders") wins over the general one ("Share"). */
const colLabel = (r: ReportId, key: string) => {
  const own = `admin.reports.col.${r}.${key}`;
  const general = `admin.reports.col.${key}`;
  return has(own) ? ta(own) : has(general) ? ta(general) : key;
};
const kpiLabel = (r: ReportId, key: string) => {
  const own = `admin.reports.kpi.${r}.${key}`;
  const k = `admin.reports.kpi.${key}`;
  return has(own) ? ta(own) : has(k) ? ta(k) : key;
};

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const todayIST = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const spanDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
const validDay = (v: unknown) =>
  typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null;

const DAY = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const DAY_ROW = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const fmtDay = (d: string) => DAY.format(new Date(`${d}T00:00:00Z`));
const period = (from: string, to: string) =>
  from === to ? fmtDay(from) : `${fmtDay(from)} – ${fmtDay(to)}`;

function presets(today: string) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;
  return [
    { id: "today", label: ta("admin.reports.preset.today"), from: today, to: today },
    { id: "7", label: ta("admin.reports.preset.7"), from: addDays(today, -6), to: today },
    { id: "30", label: ta("admin.reports.preset.30"), from: addDays(today, -29), to: today },
    { id: "90", label: ta("admin.reports.preset.90"), from: addDays(today, -89), to: today },
    { id: "month", label: ta("admin.reports.preset.month"), from: monthStart, to: today },
    {
      id: "lastMonth",
      label: ta("admin.reports.preset.lastMonth"),
      from: lastMonthStart,
      to: lastMonthEnd,
    },
  ];
}

/* Values --------------------------------------------------------------------------------------------------- */

type Col = ReportResult["columns"][number];
type Val = string | number | null | undefined;

const pct = (v: number) => `${(v * 100).toFixed(v >= 0.995 || v === 0 ? 0 : 1)}%`;

function show(type: Col["type"], v: Val, short = false): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "string" && type !== "date") return v;
  const n = Number(v);
  switch (type) {
    case "money":
      return short ? moneyShort(n) : money(n);
    case "integer":
      return n.toLocaleString("en-IN");
    case "percent":
      return pct(n);
    case "minutes":
      return ta("admin.reports.minutes", { value: n.toLocaleString("en-IN") });
    case "date":
      return DAY_ROW.format(new Date(`${String(v)}T00:00:00Z`));
    default:
      return String(v);
  }
}

const Unknown = () => (
  <span className="text-ink-3">
    <span aria-hidden="true">—</span>
    <span className="sr-only">{ta("admin.reports.notKnown")}</span>
  </span>
);

const statusClass = (s: ExportRow["status"]) =>
  cn(
    "inline-flex items-center gap-1.5 text-caption font-medium",
    s === "ready" ? "text-success" : s === "failed" ? "text-danger" : "text-ink-3",
  );

/** Numbers right-aligned; text and days on the left. */
const alignOf = (c: Col) => (c.type === "text" || c.type === "date" ? undefined : "right");
/** A line with nothing in it (a day without orders) is shown quieter, so the busy days stand out. */
const quiet = (cols: Col[], cells: Record<string, Val>) =>
  cols.every((c) => c.type === "text" || c.type === "date" || !Number(cells[c.key]));

/** Share-like columns get a thin bar next to the number so the biggest lines stand out at a glance. */
const BAR_COLS = new Set(["share", "of_placed"]);

function Cell({ col, value }: { col: Col; value: Val }) {
  const text = show(col.type, value);
  if (text === null) return <Unknown />;
  if (col.type === "percent" && BAR_COLS.has(col.key)) {
    const w = Math.max(0, Math.min(100, Number(value) * 100));
    return (
      <span className="inline-flex items-center justify-end gap-2">
        <span
          aria-hidden="true"
          className="h-1.5 w-12 overflow-hidden rounded-full bg-sunken max-md:hidden"
        >
          <span className="block h-full rounded-full bg-navy" style={{ width: `${w}%` }} />
        </span>
        <span className="num">{text}</span>
      </span>
    );
  }
  return <span className={col.type === "text" ? undefined : "num"}>{text}</span>;
}

/* Page ----------------------------------------------------------------------------------------------------- */

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requirePermission("reports.view");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);

  const report: ReportId = (REPORT_IDS as readonly string[]).includes(one("r") ?? "")
    ? (one("r") as ReportId)
    : "sales_by_day";
  const today = todayIST();
  let from = validDay(one("from")) ?? addDays(today, -29);
  let to = validDay(one("to")) ?? today;
  const badRange = from > to || spanDays(from, to) > REPORT_MAX_DAYS;
  if (badRange) {
    from = addDays(today, -29);
    to = today;
  }
  // The period form sends cmp=1 with an optional compare=1; links carry compare=0 only when it's off.
  const compare = one("cmp") ? one("compare") === "1" : one("compare") !== "0";

  const api = await userApi();
  const canDownload = can(staff, "exports.create");
  const [res, mine] = await Promise.all([
    api.admin.reports.run({ report, from, to, compare }),
    canDownload ? core(api).exports.list({}) : Promise.resolve([] as ExportRow[]),
  ]);
  const downloads = itemsOf(mine)
    .filter((x) => x.kind.startsWith("report_"))
    .slice(0, 8);

  const href = (change: { r?: ReportId; from?: string; to?: string }) => {
    const p = new URLSearchParams({
      r: change.r ?? report,
      from: change.from ?? from,
      to: change.to ?? to,
    });
    if (!compare) p.set("compare", "0");
    return `/reports?${p.toString()}`;
  };
  const header = routeHeader("reports");
  const rows = res.rows;
  const primaryKey = res.columns[0]?.key;
  const chartCol = res.chart ? res.columns.find((c) => c.key === res.chart?.key) : null;

  return (
    <>
      <PageHeader
        {...header}
        meta={<HelpLink article="reports" topic={ta("admin.route.reports.title")} />}
        actions={<ReportDownload report={report} from={from} to={to} />}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[14.5rem_minmax(0,1fr)]">
        <ReportPicker current={report} href={href} />

        <div className="flex min-w-0 flex-col gap-5">
          <PeriodBar
            report={report}
            from={from}
            to={to}
            today={today}
            compare={compare}
            href={href}
            badRange={badRange}
          />

          <section aria-labelledby="report-title" className="flex flex-col gap-4">
            <div>
              <h2 id="report-title" className="text-h2 font-semibold text-ink">
                {titleOf(report)}
              </h2>
              <p className="max-w-3xl mt-1 text-body-sm text-ink-2">{descOf(report)}</p>
              <p className="mt-1.5 text-caption text-ink-3">
                <span className="num font-medium text-ink-2">{period(from, to)}</span>
                <span aria-hidden="true"> · </span>
                {res.previous
                  ? ta("admin.reports.compareOn", {
                      period: period(res.previous.from, res.previous.to),
                    })
                  : ta("admin.reports.compareOff")}
              </p>
            </div>

            <KpiRow
              className={cn(
                "md:grid-cols-2",
                res.headline.length === 5 ? "sm:grid-cols-3 xl:grid-cols-5" : "xl:grid-cols-4",
              )}
            >
              {res.headline.map((h) => {
                const value = show(h.type, h.value, h.type === "money");
                const before = h.previous;
                const deltaOk =
                  res.previous !== null &&
                  h.value !== null &&
                  before !== null &&
                  (h.type === "money" || h.type === "integer");
                const was =
                  res.previous && before !== null && !deltaOk
                    ? ta("admin.reports.wasBefore", { value: show(h.type, before, true) ?? "" })
                    : res.previous &&
                        before === null &&
                        h.value !== null &&
                        h.key.startsWith("stock")
                      ? ta("admin.reports.nowFigure")
                      : undefined;
                return (
                  <KpiTile
                    key={h.key}
                    label={kpiLabel(report, h.key)}
                    value={value ?? ta("admin.reports.notKnown")}
                    delta={deltaOk ? { now: h.value!, before: before! } : undefined}
                    period={ta("admin.reports.vsPrevious")}
                    invert={h.invert}
                    hint={
                      was ??
                      (res.previous && before === 0 && deltaOk
                        ? ta("admin.reports.noPrevious")
                        : undefined)
                    }
                  />
                );
              })}
            </KpiRow>

            {res.chart && res.chart.points.length > 1 && chartCol ? (
              <Panel bodyClassName="p-4">
                <ReportChart
                  points={res.chart.points}
                  kind={res.chart.type}
                  name={colLabel(report, chartCol.key)}
                  showTotal={res.chart.type !== "percent"}
                />
              </Panel>
            ) : null}

            <div className="overflow-hidden rounded-md border border-line bg-surface">
              {rows.length === 0 ? (
                <Empty
                  icon={<ChartLineUp size={40} aria-hidden />}
                  title={ta("admin.reports.empty")}
                  body={ta("admin.reports.emptyBody")}
                  action={
                    <Link
                      href={href({ from: addDays(today, -89), to: today })}
                      className={buttonClass({ variant: "secondary" })}
                    >
                      {ta("admin.reports.preset.90")}
                    </Link>
                  }
                />
              ) : (
                <>
                  <div
                    role="region"
                    aria-label={ta("admin.reports.caption", {
                      name: titleOf(report),
                      period: period(from, to),
                    })}
                    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                    tabIndex={0}
                    // `relative` keeps the sr-only caption inside the scroll box (else it widens the page).
                    className="relative -outline-offset-2 md:overflow-x-auto"
                  >
                    <table className="dt-table">
                      <caption className="sr-only">
                        {ta("admin.reports.caption", {
                          name: titleOf(report),
                          period: period(from, to),
                        })}
                      </caption>
                      <thead>
                        <tr>
                          {res.columns.map((c) => (
                            <th key={c.key} scope="col" data-align={alignOf(c)}>
                              {colLabel(report, c.key)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr
                            key={r.id}
                            className={cn(
                              r.emphasis && "[&>td]:bg-navy-subtle/50",
                              quiet(res.columns, r.cells) &&
                                "text-ink-3 max-md:py-2 max-md:[&>td:not([data-primary])]:!hidden max-md:[&>td[data-primary]>.dt-cell]:pb-0",
                            )}
                          >
                            {res.columns.map((c) => {
                              const primary = c.key === primaryKey;
                              const v = r.cells[c.key];
                              return (
                                <td
                                  key={c.key}
                                  data-align={alignOf(c)}
                                  data-label={primary ? undefined : colLabel(report, c.key)}
                                  data-primary={primary ? "" : undefined}
                                  className={
                                    primary && c.type === "text" ? "md:min-w-48" : undefined
                                  }
                                >
                                  <div className="dt-cell">
                                    {primary && r.href ? (
                                      <Link
                                        href={r.href}
                                        className="font-medium text-ink hover:text-navy hover:underline"
                                      >
                                        {show(c.type, v) ?? "—"}
                                      </Link>
                                    ) : primary ? (
                                      <span className={cn(r.emphasis && "font-medium")}>
                                        <Cell col={c} value={v} />
                                        {quiet(res.columns, r.cells) ? (
                                          <span className="font-normal md:hidden">
                                            {" "}
                                            · {ta("admin.reports.nothing")}
                                          </span>
                                        ) : null}
                                      </span>
                                    ) : (
                                      <Cell col={c} value={v} />
                                    )}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                      {res.totals ? (
                        <tfoot className="max-md:hidden">
                          <tr className="[&>td]:bg-head [&>td]:border-t [&>td]:border-line [&>td]:px-3 [&>td]:py-2.5 [&>td]:font-semibold [&>td:first-child]:pl-4 [&>td:last-child]:pr-4">
                            {res.columns.map((c, i) => (
                              <td key={c.key} data-align={alignOf(c)}>
                                {i === 0 ? (
                                  ta("admin.reports.total")
                                ) : res.totals && c.key in res.totals ? (
                                  <span className="num">{show(c.type, res.totals[c.key])}</span>
                                ) : null}
                              </td>
                            ))}
                          </tr>
                        </tfoot>
                      ) : null}
                    </table>
                  </div>
                  {res.totals ? (
                    <section
                      aria-label={ta("admin.reports.totalsTitle")}
                      className="bg-head border-t border-line px-4 py-3 md:hidden"
                    >
                      <h3 className="text-body-sm font-semibold text-ink">
                        {ta("admin.reports.totalsTitle")}
                      </h3>
                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
                        {res.columns
                          .filter((c) => res.totals && c.key in res.totals)
                          .map((c) => (
                            <div key={c.key} className="contents">
                              <dt className="text-caption text-ink-3">{colLabel(report, c.key)}</dt>
                              <dd className="num text-body-sm font-semibold text-ink">
                                {show(c.type, res.totals?.[c.key])}
                              </dd>
                            </div>
                          ))}
                      </dl>
                    </section>
                  ) : null}
                </>
              )}
            </div>
            {res.truncated ? (
              <p className="text-caption text-ink-2">
                {ta("admin.reports.truncated", { count: rows.length.toLocaleString("en-IN") })}
              </p>
            ) : null}
            <p className="text-caption text-ink-3">{ta("admin.reports.footnote")}</p>
          </section>

          {canDownload ? <Downloads items={downloads} /> : null}
        </div>
      </div>
    </>
  );
}

/* Pieces --------------------------------------------------------------------------------------------------- */

function ReportLinks({
  current,
  href,
}: {
  current: ReportId;
  href: (c: { r: ReportId }) => string;
}) {
  return (
    <div className="flex flex-col gap-4">
      {GROUPS.map((g) => (
        <div key={g.id}>
          <h2 className="tracking-wide px-3 pb-1 text-caption font-semibold text-ink-3 uppercase">
            {ta(`admin.reports.group.${g.id}`)}
          </h2>
          <ul className="flex flex-col">
            {g.reports.map((r) => (
              <li key={r}>
                <Link
                  href={href({ r })}
                  aria-current={r === current ? "page" : undefined}
                  className={cn(
                    "flex min-h-10 items-center rounded-sm px-3 py-2 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink",
                    r === current &&
                      "bg-navy-subtle font-medium text-navy hover:bg-navy-subtle hover:text-navy",
                  )}
                >
                  {titleOf(r)}
                </Link>
              </li>
            ))}
            {g.id === "orders" ? (
              <li>
                <Link
                  href="/on-time"
                  className="flex min-h-10 items-center gap-2 rounded-sm px-3 py-2 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink"
                >
                  <Timer size={16} aria-hidden className="shrink-0" />
                  <span className="min-w-0 flex-1">{ta("admin.reports.onTime.title")}</span>
                  <ArrowSquareOut size={14} aria-hidden className="shrink-0 text-ink-3" />
                  <span className="sr-only">: {ta("admin.reports.onTime.desc")}</span>
                </Link>
              </li>
            ) : null}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** A side list on wide screens; on phones and tablets a "Report: …" button that opens the same list. */
function ReportPicker({
  current,
  href,
}: {
  current: ReportId;
  href: (c: { r: ReportId }) => string;
}) {
  return (
    <>
      <nav
        aria-label={ta("admin.reports.pick")}
        className="max-lg:hidden lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto"
      >
        <ReportLinks current={current} href={href} />
      </nav>
      <details className="group rounded-md border border-line bg-surface lg:hidden">
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-body-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 truncate">
            {ta("admin.reports.pickCurrent", { name: titleOf(current) })}
          </span>
          <CaretDown
            size={16}
            aria-hidden
            className="shrink-0 text-ink-3 transition-transform group-open:rotate-180"
          />
        </summary>
        <div className="border-t border-line p-2">
          <ReportLinks current={current} href={href} />
        </div>
      </details>
    </>
  );
}

function PeriodBar({
  report,
  from,
  to,
  today,
  compare,
  href,
  badRange,
}: {
  report: ReportId;
  from: string;
  to: string;
  today: string;
  compare: boolean;
  href: (c: { from: string; to: string }) => string;
  badRange: boolean;
}) {
  const list = presets(today);
  const field =
    "h-11 w-full min-w-0 rounded-sm border border-control bg-surface px-3 text-body-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-navy";
  return (
    <section
      aria-label={ta("admin.reports.period")}
      className="rounded-md border border-line bg-surface p-3 sm:p-4"
    >
      {badRange ? (
        <p
          role="alert"
          className="mb-3 rounded-sm bg-warning-subtle px-3 py-2 text-body-sm text-warning"
        >
          {ta("admin.reports.badRange")}
        </p>
      ) : null}
      <ul
        className="-mx-3 flex scrollbar-none gap-1.5 overflow-x-auto px-3 sm:mx-0 sm:flex-wrap sm:px-0"
        aria-label={ta("admin.reports.period")}
      >
        {list.map((p) => {
          const on = p.from === from && p.to === to;
          return (
            <li key={p.id}>
              <Link
                href={href({ from: p.from, to: p.to })}
                aria-current={on ? "true" : undefined}
                className={cn(
                  "inline-flex h-9 items-center rounded-full border px-3.5 text-body-sm whitespace-nowrap transition-colors",
                  on
                    ? "border-navy bg-navy text-white"
                    : "border-line bg-surface text-ink-2 hover:border-control hover:text-ink",
                )}
              >
                {p.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <Form
        action="/reports"
        className="mt-3 grid grid-cols-2 items-end gap-3 border-t border-line pt-3 sm:grid-cols-[minmax(0,10.5rem)_minmax(0,10.5rem)_auto] md:flex md:flex-wrap"
      >
        <input type="hidden" name="r" value={report} />
        <input type="hidden" name="cmp" value="1" />
        <label className="flex min-w-0 flex-col gap-1 md:w-44">
          <span className="text-caption font-medium text-ink-2">{ta("admin.reports.from")}</span>
          <input
            type="date"
            name="from"
            defaultValue={from}
            max={today}
            required
            className={field}
            aria-describedby="range-hint"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 md:w-44">
          <span className="text-caption font-medium text-ink-2">{ta("admin.reports.to")}</span>
          <input
            type="date"
            name="to"
            defaultValue={to}
            max={today}
            required
            className={field}
            aria-describedby="range-hint"
          />
        </label>
        <label className="col-span-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-body-sm text-ink sm:col-span-1 md:px-1">
          <input
            type="checkbox"
            name="compare"
            value="1"
            defaultChecked={compare}
            className="size-5 shrink-0 accent-navy"
          />
          {ta("admin.reports.compare")}
        </label>
        <button
          type="submit"
          className={buttonClass({
            variant: "secondary",
            className: "col-span-2 sm:col-span-1",
          })}
        >
          {ta("admin.reports.apply")}
        </button>
      </Form>
      <p id="range-hint" className="mt-2 text-caption text-ink-3">
        {ta("admin.reports.rangeHint")}
      </p>
    </section>
  );
}

function Downloads({
  items,
}: {
  items: {
    id: string;
    title: string;
    format: string;
    status: "queued" | "running" | "ready" | "failed" | "expired";
    rowCount: number | null;
    createdAt: string;
    error: string | null;
  }[];
}) {
  return (
    <Panel
      id="downloads"
      title={ta("admin.reports.downloads")}
      bodyClassName="p-0"
      action={
        <span className="text-caption text-ink-3 max-sm:hidden">
          {ta("admin.reports.downloadsHint")}
        </span>
      }
    >
      <RefreshWhileMaking items={items} />
      {items.length === 0 ? (
        <p className="px-4 py-5 text-body-sm text-ink-2">{ta("admin.reports.downloadsEmpty")}</p>
      ) : (
        <ul className="divide-y divide-line" aria-live="polite">
          {items.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1 basis-56">
                <p className="truncate text-body-sm font-medium text-ink">{x.title}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-ink-3">
                  <span className="font-medium text-ink-2 uppercase">
                    {x.format === "xlsx" ? "Excel" : x.format}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{dateTime(x.createdAt)}</span>
                  {x.rowCount !== null ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="num">{ta("admin.reports.rows", { count: x.rowCount })}</span>
                    </>
                  ) : null}
                </p>
              </div>
              <span className={statusClass(x.status)}>
                {ta(`admin.reports.status.${x.status}`)}
              </span>
              {x.status === "ready" ? <DownloadAgain id={x.id} title={x.title} /> : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
