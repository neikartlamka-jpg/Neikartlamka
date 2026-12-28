import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Timer } from "@phosphor-icons/react/ssr";
import type { OnTimeDayRow, OnTimeReport, OnTimeRow } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { FixedExport } from "@/components/delivery/period-export";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import {
  Chip,
  Empty,
  FilterTabs,
  PageHeader,
  Panel,
  rowClass,
  Table,
  withParams,
} from "@/components/ui";
import { dateShort } from "@/lib/format";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.nav.onTime") };

const PERIODS = [7, 30, 90] as const;
const VIEWS = ["day", "shop", "rider"] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABEL: Record<View, Parameters<typeof ta>[0]> = {
  day: "admin.onTime.view.day",
  shop: "admin.onTime.view.shop",
  rider: "admin.onTime.view.rider",
};

const tone = (pct: number | null) =>
  pct == null ? "neutral" : pct >= 90 ? "success" : pct >= 75 ? "warning" : "danger";

type AnyRow = (OnTimeRow | OnTimeDayRow) & { key: string; label: string };

function Rows({ rows, view }: { rows: AnyRow[]; view: View }) {
  if (!rows.length)
    return <Empty title={ta("admin.onTime.rowsEmpty")} body={ta("admin.onTime.rowsEmptyBody")} />;
  return (
    <Table
      fit
      caption={ta(
        view === "day"
          ? "admin.onTime.captionDay"
          : view === "shop"
            ? "admin.onTime.captionShop"
            : "admin.onTime.captionRider",
      )}
      head={
        <>
          <th scope="col">
            {view === "day"
              ? ta("admin.onTime.col.day")
              : view === "shop"
                ? ta("admin.sellers.col.shop")
                : ta("admin.riders.assign.rider")}
          </th>
          <th scope="col" className="text-right">
            {ta("admin.onTime.col.delivered")}
          </th>
          <th scope="col" className="text-right">
            {ta("admin.onTime.col.late")}
          </th>
          <th scope="col" className="text-right max-md:hidden">
            {ta("admin.onTime.col.avgDelay")}
          </th>
          <th scope="col" className="text-right">
            {ta("admin.onTime.col.onTime")}
          </th>
        </>
      }
    >
      {rows.map((r) => (
        <tr key={r.key} className={cn(rowClass, r.delivered === 0 && "text-ink-3")}>
          <td className={cn("font-medium", view === "day" && "num")}>{r.label}</td>
          <td className="num text-right">{r.delivered}</td>
          <td className={`num text-right ${r.late ? "" : "text-ink-3"}`}>{r.late}</td>
          <td className="num text-right text-ink-2 max-md:hidden">
            {r.avgLateMinutes == null
              ? "—"
              : ta("admin.onTime.minutes", { mins: r.avgLateMinutes })}
          </td>
          <td className="text-right">
            {r.delivered ? (
              <Chip tone={tone(r.onTimePercent)}>
                <span className="num">{r.onTimePercent == null ? "—" : `${r.onTimePercent}%`}</span>
              </Chip>
            ) : (
              <span className="text-ink-3">—</span>
            )}
          </td>
        </tr>
      ))}
    </Table>
  );
}

/** Where the hour goes: average minutes from placing to each step, drawn against the 60-minute promise. */
function Stages({ stages }: { stages: OnTimeReport["stages"] }) {
  const steps = [
    ["admin.onTime.stage.accept", stages.accept],
    ["admin.onTime.stage.pack", stages.pack],
    ["admin.onTime.stage.pickUp", stages.pickUp],
    ["admin.onTime.stage.deliver", stages.deliver],
  ] as const;
  if (steps.every(([, v]) => v === null))
    return <p className="text-body-sm text-ink-3">{ta("admin.onTime.stagesEmpty")}</p>;
  return (
    <ol className="flex flex-col gap-3">
      {steps.map(([label, v]) => (
        <li
          key={label}
          className="grid grid-cols-[8.5rem_minmax(0,1fr)_4.5rem] items-center gap-3 max-sm:grid-cols-[7rem_minmax(0,1fr)_4rem]"
        >
          <span className="text-body-sm text-ink-2">{ta(label)}</span>
          <span className="relative h-2 rounded-full bg-sunken" aria-hidden>
            {v !== null ? (
              <span
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full",
                  v > 60 ? "bg-danger" : v > 40 ? "bg-warning" : "bg-navy",
                )}
                style={{ width: `${Math.min(100, (v / 60) * 100)}%` }}
              />
            ) : null}
          </span>
          <span className="num text-right text-body-sm font-medium">
            {v === null ? "—" : ta("admin.onTime.minutes", { mins: Math.round(v) })}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** phase2plan.md 4.11: on-time report by day / shop / rider, average minutes per step, Excel/PDF/CSV. */
export default async function OnTimePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await requirePermission("orders.view");
  const sp = await searchParams;
  const days = PERIODS.find((d) => String(d) === sp.days) ?? 30;
  const view: View = VIEWS.find((v) => v === sp.by) ?? "day";
  const r = await (await userApi()).admin.onTimeReport({ days });
  const o = r.overall;
  const current = { days: String(days), by: view };
  const rows: AnyRow[] =
    view === "day"
      ? [...r.byDay].reverse().map((d) => ({ ...d, key: d.date, label: dateShort(d.date) }))
      : (view === "shop" ? r.shops : r.riders).map((x) => ({ ...x, key: x.id, label: x.name }));
  return (
    <>
      <PageHeader
        {...routeHeader("onTime")}
        meta={<HelpLink article="one-hour-delivery" topic={ta("admin.nav.onTime")} />}
        actions={
          can(staff, "reports.view") ? (
            <FixedExport kind="on_time_deliveries" params={{ days: String(days) }} />
          ) : null
        }
      />
      <div className="mb-4">
        <FilterTabs
          label={ta("admin.onTime.period")}
          tabs={PERIODS.map((d) => ({
            href: withParams("/on-time", current, { days: d }),
            label: ta("admin.onTime.lastDays", { days: d }),
            current: d === days,
          }))}
        />
      </div>
      <KpiRow className="mb-5">
        <KpiTile label={ta("admin.onTime.kpi.deliveries")} value={String(o.delivered)} />
        <KpiTile
          label={ta("admin.onTime.col.onTime")}
          value={o.onTimePercent == null ? "—" : `${o.onTimePercent}%`}
          tone={
            o.onTimePercent == null
              ? "neutral"
              : o.onTimePercent >= 90
                ? "success"
                : o.onTimePercent >= 75
                  ? "warning"
                  : "danger"
          }
        />
        <KpiTile
          label={ta("admin.onTime.col.late")}
          value={String(o.late)}
          tone={o.late ? "danger" : "neutral"}
        />
        <KpiTile
          label={ta("admin.onTime.kpi.avgDelivered")}
          value={
            r.stages.deliver === null
              ? "—"
              : ta("admin.onTime.minutes", { mins: Math.round(r.stages.deliver) })
          }
        />
      </KpiRow>
      {o.delivered === 0 ? (
        <div className="rounded-md border border-line bg-surface">
          <Empty
            icon={<Timer size={40} aria-hidden />}
            title={ta("admin.onTime.empty")}
            body={ta("admin.onTime.emptyBody")}
            action={
              <Link
                href="/delivery#riders"
                className="text-body-sm font-medium text-navy hover:underline"
              >
                {ta("admin.onTime.seeRiders")}
              </Link>
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <section
            className="min-w-0 rounded-md border border-line bg-surface"
            aria-label={ta("admin.onTime.breakdown")}
          >
            <div className="px-4 pt-1">
              <FilterTabs
                label={ta("admin.onTime.breakdown")}
                tabs={VIEWS.map((v) => ({
                  href: withParams("/on-time", current, { by: v }),
                  label: ta(VIEW_LABEL[v]),
                  current: v === view,
                }))}
              />
            </div>
            <Rows rows={rows} view={view} />
          </section>
          <Panel id="stages" title={ta("admin.onTime.stagesTitle")} className="xl:self-start">
            <p className="mb-4 text-caption text-ink-3">{ta("admin.onTime.stagesIntro")}</p>
            <Stages stages={r.stages} />
          </Panel>
        </div>
      )}
    </>
  );
}
