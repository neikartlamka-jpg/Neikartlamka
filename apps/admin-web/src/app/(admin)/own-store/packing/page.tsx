import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowSquareOut, Clock, FileText, Package, Printer } from "@phosphor-icons/react/ssr";
import { PACKING_TABS, type PackingOrder, type PackingTab } from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { ownStoreCrumbs } from "@/components/own-store/bits";
import { OwnStoreNav } from "@/components/own-store/own-store-nav";
import { AutoRefresh, PackingActions } from "@/components/own-store/packing-actions";
import { Chip, Empty, FilterTabs, PageHeader, Thumb } from "@/components/ui";
import { withBase } from "@/lib/base-path";
import { ago, dateTime, money, time } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.ownStore.packing.title") };

const TAB_LABEL: Record<PackingTab, string> = {
  new: ta("admin.ownStore.packing.tab.new"),
  preparing: ta("admin.ownStore.packing.tab.preparing"),
  ready: ta("admin.ownStore.packing.tab.ready"),
  done: ta("admin.ownStore.packing.tab.done"),
};

/** Server render time (one per request), so every card measures "late" against the same moment. */
const requestTime = () => Date.now();

/** "3:40 pm" today, "26 Dec, 3:40 pm" otherwise. */
const when = (iso: string, now: number) =>
  new Date(iso).toDateString() === new Date(now).toDateString() ? time(iso) : dateTime(iso);

function Deadline({
  label,
  iso,
  now,
}: {
  label: "acceptBy" | "packBy" | "promisedBy";
  iso: string;
  now: number;
}) {
  const late = new Date(iso).getTime() < now;
  return (
    <Chip tone={late ? "danger" : "neutral"}>
      <Clock size={12} aria-hidden />
      {ta(`admin.ownStore.packing.${label}`, { time: when(iso, now) })}
      {late ? <span className="font-semibold">· {ta("admin.ownStore.packing.late")}</span> : null}
    </Chip>
  );
}

const secondary = buttonClass({ variant: "ghost", size: "sm", className: "text-navy" });

function OrderCard({ o, tab, now }: { o: PackingOrder; tab: PackingTab; now: number }) {
  const units = o.items.reduce((s, i) => s + i.qty, 0);
  const deadline =
    o.actions.includes("accept") && o.acceptBy
      ? ({ label: "acceptBy", iso: o.acceptBy } as const)
      : o.actions.includes("pack") && o.packBy
        ? ({ label: "packBy", iso: o.packBy } as const)
        : null;
  return (
    <li className="min-w-0">
      <article
        aria-labelledby={`o-${o.id}`}
        className="flex h-full min-w-0 flex-col rounded-md border border-line bg-surface"
      >
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h3
              id={`o-${o.id}`}
              className="flex flex-wrap items-center gap-2 font-semibold text-ink"
            >
              <span className="font-mono text-body break-all">{o.subOrderNo}</span>
              {tab === "done" ? <Chip>{o.statusLabel}</Chip> : null}
            </h3>
            <p className="mt-0.5 text-caption text-ink-3">
              {ta("admin.ownStore.packing.placed", { ago: ago(o.placedAt) })} ·{" "}
              <span className="break-words text-ink-2">
                {o.customerName}
                {o.locality ? `, ${o.locality}` : ""}
              </span>
            </p>
          </div>
          {/* ml-auto keeps the amount on the right when a long name pushes it onto its own line. */}
          <div className="ml-auto text-right">
            <p className="font-semibold text-ink tabular-nums">{money(o.totalPaise)}</p>
            {o.paymentMethod === "cod" && o.codAmountPaise > 0 ? (
              <Chip tone="warning">
                {ta("admin.ownStore.packing.cod", { amount: money(o.codAmountPaise) })}
              </Chip>
            ) : (
              <Chip tone="success">{ta("admin.ownStore.packing.paid")}</Chip>
            )}
          </div>
        </header>

        <div className="flex-1 px-4 py-3">
          <p className="mb-2 text-caption font-medium text-ink-3">
            {ta("admin.ownStore.packing.items", { count: units })}
          </p>
          <ul className="flex flex-col gap-2.5">
            {o.items.map((i, n) => (
              <li key={`${i.sku}-${n}`} className="flex min-w-0 items-center gap-3">
                <Thumb imageKey={i.imageKey} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-body-sm font-medium break-words text-ink">
                    {i.title}
                  </p>
                  <p className="text-caption break-all text-ink-3">
                    {[i.variantLabel, i.sku].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <span className="shrink-0 text-body-sm font-semibold text-ink tabular-nums">
                  {ta("admin.ownStore.packing.qty", { qty: i.qty })}
                </span>
              </li>
            ))}
          </ul>
          {deadline || (o.promisedBy && tab !== "done") ? (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {deadline ? <Deadline label={deadline.label} iso={deadline.iso} now={now} /> : null}
              {o.promisedBy && tab !== "done" ? (
                <Deadline label="promisedBy" iso={o.promisedBy} now={now} />
              ) : null}
            </div>
          ) : null}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-0.5">
            <Link href={`/own-store-slip/${o.id}`} className={secondary}>
              <Printer size={16} aria-hidden />
              {ta("admin.ownStore.packing.slip")}
            </Link>
            {tab !== "new" ? (
              <a
                href={withBase(`/invoice/${o.id}/pdf`)}
                target="_blank"
                rel="noreferrer"
                className={secondary}
              >
                <FileText size={16} aria-hidden />
                {ta("admin.ownStore.packing.invoice")}
              </a>
            ) : null}
            <Link href={`/orders/${o.orderId}`} className={secondary}>
              <ArrowSquareOut size={16} aria-hidden />
              {ta("admin.ownStore.packing.openOrder")}
            </Link>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 max-sm:w-full max-sm:[&>button:last-of-type]:flex-1">
            <PackingActions order={{ id: o.id, subOrderNo: o.subOrderNo, actions: o.actions }} />
          </div>
        </footer>
      </article>
    </li>
  );
}

export default async function PackingPage({ searchParams }: PageProps<"/own-store/packing">) {
  await requirePermission("catalog.manage");
  const sp = await searchParams;
  const tab: PackingTab = PACKING_TABS.find((t) => t === sp.tab) ?? "new";
  const q = await (await userApi()).admin.ownStore.packingQueue({ tab });
  const now = requestTime();
  const open = q.counts.new + q.counts.preparing + q.counts.ready;

  return (
    <>
      <PageHeader
        title={ta("admin.ownStore.packing.title")}
        description={ta("admin.ownStore.packing.desc")}
        crumbs={ownStoreCrumbs()}
        meta={<HelpLink article="own-store" topic={ta("admin.ownStore.help")} />}
      />
      <OwnStoreNav current="packing" packingCount={open} />
      <FilterTabs
        label={ta("admin.ownStore.packing.tabsLabel")}
        tabs={PACKING_TABS.map((t) => ({
          href: t === "new" ? "/own-store/packing" : `/own-store/packing?tab=${t}`,
          label: TAB_LABEL[t],
          count: q.counts[t],
          current: t === tab,
          urgent: t === "new" && q.counts.new > 0,
        }))}
      />
      <p className="mt-3 mb-4 text-caption text-ink-3" aria-live="off">
        {ta("admin.ownStore.packing.autoRefresh")}
      </p>
      {q.items.length ? (
        <ul
          aria-label={ta("admin.ownStore.packing.listLabel", { tab: TAB_LABEL[tab] })}
          className={cn("grid min-w-0 gap-4", "min-[1800px]:grid-cols-3 xl:grid-cols-2")}
        >
          {q.items.map((o) => (
            <OrderCard key={o.id} o={o} tab={tab} now={now} />
          ))}
        </ul>
      ) : (
        <div className="rounded-md border border-line bg-surface">
          <Empty
            icon={<Package size={28} aria-hidden />}
            title={ta(`admin.ownStore.packing.empty.${tab}`)}
            body={ta(`admin.ownStore.packing.emptyBody.${tab}`)}
          />
        </div>
      )}
      <AutoRefresh />
    </>
  );
}
