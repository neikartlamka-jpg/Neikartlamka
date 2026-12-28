import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Phone, Storefront, WarningOctagon } from "@phosphor-icons/react/ssr";
import type { LiveOrder } from "@toumun/contracts";
import { buttonClass, cn, type Tone } from "@toumun/ui-web";
import { AutoRefresh } from "@/components/delivery/auto-refresh";
import { clock12 } from "@/components/delivery/shared";
import { KpiRow, KpiTile } from "@/components/kpi";
import { RiderAssign } from "@/components/rider-assign";
import { Chip, Empty, PageHeader, Panel } from "@/components/ui";
import { ago, time } from "@/lib/format";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.deliveryLive.title") };
export const dynamic = "force-dynamic";

const STATE: Record<
  LiveOrder["state"],
  { tone: Tone; label: Parameters<typeof ta>[0]; bar: string }
> = {
  on_track: { tone: "success", label: "admin.delivery.live.state.onTrack", bar: "bg-success" },
  at_risk: { tone: "warning", label: "admin.delivery.live.state.atRisk", bar: "bg-warning" },
  late: { tone: "danger", label: "admin.delivery.live.state.late", bar: "bg-danger" },
};
const STAGE: Record<LiveOrder["stage"], Parameters<typeof ta>[0]> = {
  accept: "admin.delivery.live.stage.accept",
  pack: "admin.delivery.live.stage.pack",
  rider: "admin.delivery.live.stage.rider",
  pickup: "admin.delivery.live.stage.pickup",
  deliver: "admin.delivery.live.stage.deliver",
};

function OrderCard({ o, atRisk, canAssign }: { o: LiveOrder; atRisk: number; canAssign: boolean }) {
  const s = STATE[o.state];
  const pct = Math.min(100, Math.max(0, (o.minutesGone / 60) * 100));
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-md border bg-surface p-4",
        o.state === "late"
          ? "border-danger/50"
          : o.state === "at_risk"
            ? "border-warning/60"
            : "border-line",
      )}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Link
            href={`/orders/${o.orderId}`}
            className="num block truncate whitespace-nowrap text-body font-semibold text-navy hover:underline"
            title={o.subOrderNo}
          >
            {o.subOrderNo}
          </Link>
          <p className="truncate text-caption text-ink-3">
            {o.storeName} → {o.locality}
          </p>
        </div>
        <Chip tone={s.tone}>{ta(s.label)}</Chip>
      </div>
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <p
            className={cn(
              "num text-h3 font-semibold",
              o.state === "late"
                ? "text-danger"
                : o.state === "at_risk"
                  ? "text-warning"
                  : "text-ink",
            )}
          >
            {o.minutesLeft >= 0
              ? ta("admin.delivery.live.left", { mins: o.minutesLeft })
              : ta("admin.delivery.live.lateBy", { mins: -o.minutesLeft })}
          </p>
          <p className="num text-caption text-ink-3">
            {ta("admin.delivery.live.dueAt", { time: time(o.promisedBy) })}
          </p>
        </div>
        <div
          className="relative mt-2 h-1.5 rounded-full bg-sunken"
          role="img"
          aria-label={ta("admin.delivery.live.gone", { mins: o.minutesGone })}
        >
          <span
            className={cn("absolute inset-y-0 left-0 rounded-full", s.bar)}
            style={{ width: `${pct}%` }}
          />
          <span
            aria-hidden
            className="absolute -top-0.5 h-2.5 w-px bg-ink-3"
            style={{ left: `${(atRisk / 60) * 100}%` }}
          />
        </div>
        <p className="mt-1.5 text-caption text-ink-2">
          <span className="font-medium text-ink">{ta(STAGE[o.stage])}</span>
          {" · "}
          {ta("admin.delivery.live.placed", { ago: ago(o.placedAt) })}
        </p>
      </div>
      <p className="truncate text-body-sm text-ink-2">
        {o.rider
          ? ta("admin.delivery.live.riderIs", { name: o.rider.name })
          : ta("admin.delivery.live.noRiderYet")}
      </p>
      <div className="mt-auto flex flex-wrap gap-2">
        {o.storePhone ? (
          <a
            href={`tel:${o.storePhone}`}
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            <Storefront size={16} aria-hidden /> {ta("admin.delivery.live.callShop")}
          </a>
        ) : null}
        {o.rider?.phone ? (
          <a
            href={`tel:${o.rider.phone}`}
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            <Phone size={16} aria-hidden /> {ta("admin.delivery.live.callRider")}
          </a>
        ) : null}
        {canAssign && o.stage !== "accept" && o.stage !== "deliver" ? (
          <RiderAssign
            sellerOrderId={o.sellerOrderId}
            subOrderNo={o.subOrderNo}
            currentRiderId={o.rider?.id ?? null}
          />
        ) : null}
      </div>
    </li>
  );
}

/** Live one-hour board (21 Dec): every open 1-hour order against its clock, and who is out riding. */
export default async function LiveDeliveryPage() {
  const staff = await requirePermission("orders.view");
  const b = await (await userApi()).admin.delivery.live({});
  const canAssign = can(staff, "orders.manage") || can(staff, "delivery.manage");
  const order = { late: 0, at_risk: 1, on_track: 2 } as const;
  const orders = [...b.orders].sort(
    (x, y) => order[x.state] - order[y.state] || x.minutesLeft - y.minutesLeft,
  );
  const h = b.hoursToday;
  // Customers only see "within 1 hour" inside the window and with a rider on duty.
  const taking = b.windowOpen && !b.noRiderWarning;
  return (
    <>
      <PageHeader
        {...routeHeader("deliveryLive")}
        crumbs={[{ label: ta("admin.route.delivery.title"), href: "/delivery" }]}
        actions={<AutoRefresh at={b.now} seconds={15} />}
      />
      {b.noRiderWarning ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-3 rounded-md border border-danger/40 bg-danger-subtle px-4 py-3"
        >
          <WarningOctagon size={20} aria-hidden className="mt-0.5 shrink-0 text-danger" />
          <div className="min-w-0">
            <p className="text-body-sm font-semibold text-danger">
              {ta("admin.delivery.live.noRiderTitle")}
            </p>
            <p className="text-body-sm text-ink-2">{ta("admin.delivery.live.noRiderBody")}</p>
          </div>
        </div>
      ) : null}
      <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-body-sm text-ink-2">
        <Chip tone={taking ? "success" : "neutral"}>
          {taking ? ta("admin.delivery.live.taking") : ta("admin.delivery.live.notTaking")}
        </Chip>
        <span>
          {h.open
            ? ta("admin.delivery.live.hoursToday", {
                from: clock12(h.startMin),
                to: clock12(h.endMin),
              })
            : ta("admin.delivery.live.closedToday")}
          {h.open && b.lastOrderMin !== null
            ? ` · ${ta("admin.delivery.live.lastOrder", { time: clock12(b.lastOrderMin) })}`
            : ""}
        </span>
      </p>
      <KpiRow className="mb-5">
        <KpiTile label={ta("admin.delivery.live.state.onTrack")} value={String(b.counts.onTrack)} />
        <KpiTile
          label={ta("admin.delivery.live.state.atRisk")}
          value={String(b.counts.atRisk)}
          tone={b.counts.atRisk ? "warning" : "neutral"}
          hint={ta("admin.delivery.live.atRiskHint", { mins: b.atRiskMinutes })}
        />
        <KpiTile
          label={ta("admin.delivery.live.state.late")}
          value={String(b.counts.late)}
          tone={b.counts.late ? "danger" : "neutral"}
          hint={ta("admin.delivery.live.lateHint")}
        />
        <KpiTile
          label={ta("admin.riders.onDutyNow")}
          value={String(b.riders.length)}
          tone={b.riders.length ? "neutral" : "warning"}
        />
      </KpiRow>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby="live-orders" className="min-w-0">
          <h2 id="live-orders" className="sr-only">
            {ta("admin.delivery.live.openOrders")}
          </h2>
          {orders.length ? (
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
              {orders.map((o) => (
                <OrderCard
                  key={o.sellerOrderId}
                  o={o}
                  atRisk={b.atRiskMinutes}
                  canAssign={canAssign}
                />
              ))}
            </ul>
          ) : (
            <div className="rounded-md border border-line bg-surface">
              <Empty
                title={ta("admin.delivery.live.empty")}
                body={ta("admin.delivery.live.emptyBody")}
              />
            </div>
          )}
        </section>
        <Panel
          id="on-duty"
          title={ta("admin.delivery.live.ridersTitle")}
          bodyClassName="p-0"
          className="xl:self-start"
        >
          {b.riders.length ? (
            <ul className="divide-y divide-line">
              {b.riders.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-body-sm font-medium">{r.name}</p>
                    <p className="truncate text-caption text-ink-3">
                      {r.currentJob
                        ? ta("admin.delivery.live.riderJob", {
                            no: r.currentJob.subOrderNo,
                            status: r.currentJob.statusLabel,
                          })
                        : ta("admin.delivery.live.riderFree")}
                      {r.since
                        ? ` · ${ta("admin.delivery.live.since", { ago: ago(r.since) })}`
                        : ""}
                    </p>
                  </div>
                  {r.phone ? (
                    <a
                      href={`tel:${r.phone}`}
                      aria-label={ta("admin.delivery.live.callNamed", { name: r.name })}
                      className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-navy hover:bg-navy-subtle"
                    >
                      <Phone size={18} aria-hidden />
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-body-sm text-ink-3">
              {ta("admin.delivery.live.noneOnDuty")}
            </p>
          )}
        </Panel>
      </div>
    </>
  );
}
