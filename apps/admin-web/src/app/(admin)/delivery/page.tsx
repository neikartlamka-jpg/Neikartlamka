import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Broadcast, Motorcycle } from "@phosphor-icons/react/ssr";
import type { AssignmentBoard, BoardJob } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { PincodeList, TownLocalities } from "@/components/delivery/areas";
import { ExpressSettingsForm } from "@/components/delivery/express-settings";
import { FeePreview } from "@/components/delivery/fee-preview";
import { InviteRider, RiderList } from "@/components/delivery/riders";
import { ZoneEditor } from "@/components/delivery/zone-editor";
import { DeliveryRules } from "@/components/delivery-rules";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { RiderAssign } from "@/components/rider-assign";
import { Chip, Empty, PageHeader, Panel } from "@/components/ui";
import { ago, money, time } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.delivery.title") };

const SECTIONS = [
  ["areas", "admin.delivery.page.areas"],
  ["zones", "admin.delivery.page.zones"],
  ["town", "admin.delivery.page.town"],
  ["fees", "admin.delivery.page.fees"],
  ["riders", "admin.delivery.page.riders"],
  ["board", "admin.delivery.page.board"],
  ["one-hour", "admin.delivery.page.express"],
] as const;

function Job({ j, withRider = false }: { j: BoardJob; withRider?: boolean }) {
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm">
          <Link href={`/orders/${j.orderId}`} className="num font-medium text-navy hover:underline">
            {j.subOrderNo}
          </Link>
          {j.express ? <Chip tone="navy">{ta("admin.delivery.board.oneHour")}</Chip> : null}
          <span className="text-caption text-ink-2">{j.statusLabel}</span>
        </p>
        <p className="truncate text-caption text-ink-3">
          {ta("admin.delivery.board.route", {
            shop: j.storeName,
            from: j.storeLocality,
            to: j.dropLocality,
          })}
        </p>
        <p className="num truncate text-caption text-ink-3">
          {withRider ? `${ta("admin.delivery.board.with", { rider: j.riderName ?? "—" })} · ` : ""}
          {j.promisedBy
            ? ta("admin.delivery.board.dueBy", { time: time(j.promisedBy) })
            : ta("admin.delivery.board.placed", { ago: ago(j.placedAt) })}
          {j.codPaise ? ` · ${ta("admin.delivery.board.cod", { amount: money(j.codPaise) })}` : ""}
        </p>
      </div>
      <RiderAssign
        sellerOrderId={j.sellerOrderId}
        subOrderNo={j.subOrderNo}
        currentRiderId={j.riderId}
      />
    </li>
  );
}

const FIRST = 8;

/** The first few jobs, the rest behind "Show N more" (no script needed). */
function JobList({ jobs, withRider = false }: { jobs: BoardJob[]; withRider?: boolean }) {
  return (
    <>
      <ul className="divide-y divide-line">
        {jobs.slice(0, FIRST).map((j) => (
          <Job key={j.sellerOrderId} j={j} withRider={withRider} />
        ))}
      </ul>
      {jobs.length > FIRST ? (
        <details className="group border-t border-line">
          <summary className="hover:bg-row-hover flex h-11 cursor-pointer list-none items-center px-4 text-body-sm font-medium text-navy group-open:border-b group-open:border-line [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">
              {ta("admin.delivery.board.showMore", { count: jobs.length - FIRST })}
            </span>
            <span className="hidden group-open:inline">{ta("admin.delivery.board.showLess")}</span>
          </summary>
          <ul className="divide-y divide-line">
            {jobs.slice(FIRST).map((j) => (
              <Job key={j.sellerOrderId} j={j} withRider={withRider} />
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

function Board({ board }: { board: AssignmentBoard }) {
  return (
    <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_18rem]">
      <section aria-labelledby="board-un" className="min-w-0 border-line 2xl:border-r">
        <h3
          id="board-un"
          className="flex items-center justify-between border-b border-line px-4 py-2.5 text-body-sm font-semibold"
        >
          {ta("admin.delivery.board.unassigned")}
          <Chip tone={board.unassigned.length ? "warning" : "neutral"}>
            <span className="num">{board.unassigned.length}</span>
          </Chip>
        </h3>
        {board.unassigned.length ? (
          <JobList jobs={board.unassigned} />
        ) : (
          <p className="px-4 py-6 text-center text-body-sm text-ink-3">
            {ta("admin.delivery.board.noneWaiting")}
          </p>
        )}
      </section>
      <section
        aria-labelledby="board-as"
        className="min-w-0 border-t border-line 2xl:border-t-0 2xl:border-r"
      >
        <h3
          id="board-as"
          className="flex items-center justify-between border-b border-line px-4 py-2.5 text-body-sm font-semibold"
        >
          {ta("admin.delivery.board.assigned")}
          <Chip tone="neutral">
            <span className="num">{board.assigned.length}</span>
          </Chip>
        </h3>
        {board.assigned.length ? (
          <JobList jobs={board.assigned} withRider />
        ) : (
          <p className="px-4 py-6 text-center text-body-sm text-ink-3">
            {ta("admin.delivery.board.noneOut")}
          </p>
        )}
      </section>
      <section aria-labelledby="board-r" className="min-w-0 border-t border-line 2xl:border-t-0">
        <h3 id="board-r" className="border-b border-line px-4 py-2.5 text-body-sm font-semibold">
          {ta("admin.delivery.board.riders")}
        </h3>
        <ul className="divide-y divide-line">
          {board.riders.map((r) => (
            <li key={r.id} className="flex items-center gap-2 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body-sm">{r.name}</span>
                <span className="block truncate text-caption text-ink-3">
                  {r.zones.length ? r.zones.join(", ") : ta("admin.delivery.riders.allZones")}
                </span>
              </span>
              <span className="num text-caption text-ink-2">
                {ta("admin.delivery.board.jobs", { count: r.activeJobs })}
              </span>
              <Chip tone={r.onDuty ? "success" : "neutral"}>
                {r.onDuty ? ta("admin.riders.onDuty") : ta("admin.riders.offDuty")}
              </Chip>
            </li>
          ))}
          {board.riders.length === 0 ? (
            <li className="px-4 py-4 text-body-sm text-ink-3">{ta("admin.riders.empty")}</li>
          ) : null}
        </ul>
      </section>
    </div>
  );
}

/**
 * Delivery & riders (phase2plan.md 4.11): where we deliver, what it costs, who delivers it and the one-hour promise.
 * One page with a section list, so every part has its own link (/delivery#fees, /delivery#riders …).
 */
export default async function DeliveryPage() {
  await requirePermission("delivery.manage");
  const api = await userApi();
  const [pins, zones, rules, riders, board, express] = await Promise.all([
    api.admin.delivery.pincodes({}),
    api.admin.delivery.zones({}),
    api.admin.deliveryFeeRules({}),
    api.admin.delivery.riders({}),
    api.admin.delivery.board({}),
    api.admin.delivery.expressSettings({}),
  ]);
  const onDuty = riders.items.filter((r) => r.active && r.onDuty).length;
  const town = zones.localities.filter((l) => l.isExpress).length;
  const servicedPins = pins.items.filter((p) => p.serviceable);

  return (
    <>
      <PageHeader
        {...routeHeader("delivery")}
        meta={<HelpLink article="delivery" topic={ta("admin.route.delivery.title")} />}
        actions={
          <Link href="/delivery/live" className={buttonClass({ variant: "secondary" })}>
            <Broadcast size={16} aria-hidden /> {ta("admin.delivery.page.openLive")}
          </Link>
        }
      />
      <KpiRow className="mb-5">
        <KpiTile
          label={ta("admin.delivery.page.kpiPincodes")}
          value={ta("admin.delivery.page.kpiOf", { n: pins.on, total: pins.on + pins.off })}
          href="#areas"
        />
        <KpiTile label={ta("admin.delivery.page.kpiTown")} value={String(town)} href="#town" />
        <KpiTile
          label={ta("admin.riders.onDutyNow")}
          value={ta("admin.riders.ofTotal", {
            n: onDuty,
            total: riders.items.filter((r) => r.active).length,
          })}
          tone={onDuty === 0 ? "warning" : "neutral"}
          href="#riders"
        />
        <KpiTile
          label={ta("admin.delivery.page.kpiWaiting")}
          value={String(board.unassigned.length)}
          tone={board.unassigned.length ? "warning" : "neutral"}
          href="#board"
        />
      </KpiRow>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[11rem_minmax(0,1fr)]">
        <nav
          aria-label={ta("admin.delivery.page.sections")}
          className="lg:sticky lg:top-20 lg:self-start"
        >
          <ul className="-mx-4 flex scrollbar-none gap-1 overflow-x-auto px-4 lg:mx-0 lg:flex-col lg:px-0">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="inline-flex h-11 items-center rounded-sm px-3 text-body-sm whitespace-nowrap text-ink-2 hover:bg-surface hover:text-ink lg:h-9"
                >
                  {ta(label)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-5 [&>section]:scroll-mt-20">
          <Panel
            id="areas"
            title={ta("admin.delivery.page.areas")}
            bodyClassName="p-0"
            action={
              <span className="num text-caption text-ink-3">
                {ta("admin.delivery.areas.counts", { on: pins.on, off: pins.off })}
              </span>
            }
          >
            <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
              {ta("admin.delivery.areas.intro")}
            </p>
            <PincodeList rows={pins.items} />
          </Panel>

          <Panel id="zones" title={ta("admin.delivery.page.zones")} bodyClassName="p-0">
            <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
              {ta("admin.delivery.zones.intro")}
            </p>
            <ZoneEditor zones={zones.items} localities={zones.localities} />
          </Panel>

          <Panel id="town" title={ta("admin.delivery.page.town")} bodyClassName="p-0">
            <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
              {ta("admin.delivery.town.intro")}
            </p>
            <TownLocalities
              localities={zones.localities}
              pincodes={servicedPins.length ? servicedPins : pins.items}
            />
          </Panel>

          <Panel
            id="fees"
            title={ta("admin.delivery.page.fees")}
            bodyClassName="p-0"
            action={
              <span className="text-caption text-ink-3">
                {ta("admin.settings.inUse", { count: rules.rules.filter((r) => r.active).length })}
              </span>
            }
          >
            <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
              {ta("admin.delivery.fees.intro")}
            </p>
            <DeliveryRules rules={rules.rules} zones={rules.zones} stores={rules.stores} />
            <div className="border-t border-line">
              <h3 className="px-4 pt-4 text-body-sm font-semibold">
                {ta("admin.delivery.fees.previewTitle")}
              </h3>
              <FeePreview
                stores={rules.stores}
                localities={zones.localities}
                version={rules.rules.map((r) => `${r.id}:${r.updatedAt}:${r.active}`).join("|")}
              />
            </div>
          </Panel>

          <Panel
            id="riders"
            title={ta("admin.delivery.page.riders")}
            bodyClassName="p-0"
            action={<InviteRider zones={riders.zones} />}
          >
            <RiderList riders={riders.items} zones={riders.zones} />
          </Panel>

          <Panel
            id="board"
            title={ta("admin.delivery.page.board")}
            bodyClassName="p-0"
            action={
              <Link
                href="/delivery/live"
                className="inline-flex h-9 items-center gap-1 text-body-sm text-navy hover:underline"
              >
                {ta("admin.delivery.page.openLive")} <ArrowRight size={14} aria-hidden />
              </Link>
            }
          >
            {board.unassigned.length + board.assigned.length === 0 && board.riders.length === 0 ? (
              <Empty
                icon={<Motorcycle size={36} aria-hidden />}
                title={ta("admin.delivery.board.empty")}
              />
            ) : (
              <Board board={board} />
            )}
          </Panel>

          <Panel id="one-hour" title={ta("admin.delivery.page.express")} bodyClassName="p-0">
            <ExpressSettingsForm settings={express} />
          </Panel>
        </div>
      </div>
    </>
  );
}
