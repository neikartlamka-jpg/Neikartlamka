import type { Metadata } from "next";
import Link from "next/link";
import { Receipt } from "@phosphor-icons/react/ssr";
import { SELLER_TABS } from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { ts } from "@toumun/i18n/seller";
import { Empty, LinkTabs, PageHeader } from "@/components/hub";
import { LiveRefresh } from "@/components/live-refresh";
import { OrderCard } from "@/components/order-card";
import { ReturnCard } from "@/components/return-card";
import { HubSearch } from "@/components/top-bar";
import { requirePermission, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.orders.title") };

type Tab = (typeof SELLER_TABS)[number];
const LABEL: Record<Tab, string> = {
  new: ts("seller.orders.webTab.new"),
  preparing: ts("seller.orders.webTab.preparing"),
  ready: ts("seller.orders.webTab.ready"),
  history: ts("seller.orders.webTab.history"),
};
const EMPTY: Record<Tab, [string, string]> = {
  new: [ts("seller.orders.empty.newTitle"), ts("seller.orders.empty.newBody")],
  preparing: [ts("seller.orders.empty.preparingTitle"), ts("seller.orders.empty.preparingBody")],
  ready: [ts("seller.orders.empty.readyTitle"), ts("seller.orders.empty.readyBody")],
  history: [ts("seller.orders.empty.historyTitle"), ts("seller.orders.empty.historyBody")],
};
const HINT: Record<Tab, string> = {
  new: ts("seller.orders.hint.new"),
  preparing: ts("seller.orders.hint.preparing"),
  ready: ts("seller.orders.hint.ready"),
  history: ts("seller.orders.hint.history"),
};

export default async function OrdersPage({ searchParams }: PageProps<"/orders">) {
  await requirePermission("orders");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase().slice(0, 80) : "";
  const api = await userApi();
  if (sp.tab === "returns")
    return <ReturnsView view={sp.view === "done" ? "done" : "open"} q={q} />;
  const home = await api.seller.home({});
  const waiting: Record<Exclude<Tab, "history">, number> = {
    new: home.counts.new,
    preparing: home.counts.preparing,
    ready: home.counts.ready + home.counts.outForDelivery,
  };
  // With no tab chosen, open on the first stage that has work in it, not an empty "To accept".
  const tab: Tab =
    SELLER_TABS.find((t) => t === sp.tab) ??
    (["new", "preparing", "ready"] as const).find((t) => waiting[t] > 0) ??
    "new";
  const all = await api.seller.orders({ tab });
  const orders = q
    ? all.filter((o) =>
        [o.subOrderNo, o.customerName, o.locality, ...o.items.map((i) => `${i.title} ${i.sku}`)]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : all;
  const count: Record<Tab, number | null> = { ...waiting, history: null };
  const tabHref = (t: Tab) => `/orders?tab=${t}`;
  return (
    <div>
      <LiveRefresh />
      <PageHeader title={ts("seller.orders.title")} description={HINT[tab]} />
      {/* The top bar's search filters orders here; on phones it is hidden, so show it once below. */}
      <HubSearch id="orders-q" defaultValue={q} className="mb-4 md:hidden" />
      <OrderTabs current={tab} counts={count} />
      <p className="mt-4 mb-3 text-caption text-ink-3" aria-live="polite">
        {q
          ? `${ts("seller.orders.matchCount", { shown: orders.length, total: all.length, q })} `
          : ts("seller.orders.orderCount", { count: orders.length })}
        {q ? (
          <Link href={tabHref(tab)} className="font-medium text-navy hover:underline">
            {ts("seller.orders.clearFilter")}
          </Link>
        ) : null}
      </p>
      {orders.length === 0 ? (
        <div className="rounded-sm border border-line bg-surface">
          <Empty
            icon={<Receipt size={24} aria-hidden />}
            title={q ? ts("seller.orders.noMatch") : EMPTY[tab][0]}
            body={q ? ts("seller.orders.noMatchBody") : EMPTY[tab][1]}
            action={
              q ? (
                <Link
                  href={tabHref(tab)}
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                >
                  {ts("seller.orders.showAll", { label: LABEL[tab].toLowerCase() })}
                </Link>
              ) : tab === "new" && count.preparing ? (
                <Link
                  href="/orders?tab=preparing"
                  className={buttonClass({ variant: "secondary", size: "sm" })}
                >
                  {ts("seller.orders.countToPack", { count: count.preparing })}
                </Link>
              ) : null
            }
          />
        </div>
      ) : (
        <ul className={cn("flex flex-col gap-3")}>
          {orders.map((o) => (
            <li key={o.id}>
              <OrderCard order={o} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type AnyTab = Tab | "returns";

function OrderTabs({
  current,
  counts,
}: {
  current: AnyTab;
  counts: Partial<Record<AnyTab, number | null>>;
}) {
  return (
    <LinkTabs
      label={ts("seller.orders.stageLabel")}
      current={current}
      items={[
        ...SELLER_TABS.map((t) => ({
          key: t,
          label: LABEL[t],
          href: `/orders?tab=${t}`,
          count: counts[t] ?? null,
          urgent: t === "new",
        })),
        {
          key: "returns",
          label: ts("seller.orders.tab.returns"),
          href: "/orders?tab=returns",
          count: counts.returns ?? null,
          urgent: false,
        },
      ]}
    />
  );
}

/** Returns tab (phase1plan.md 8.2): approve or reject with the customer's photos, then confirm the parcel came back. */
async function ReturnsView({ view, q }: { view: "open" | "done"; q: string }) {
  const api = await userApi();
  const all = await api.seller.returns({ tab: view });
  const returns = q
    ? all.filter((r) =>
        [r.subOrderNo, r.customerName, r.locality, r.reasonLabel, ...r.items.map((i) => i.title)]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : all;
  const waiting =
    view === "open" ? all.filter((r) => r.canDecide || r.canMarkReceived).length : null;
  return (
    <div>
      <LiveRefresh />
      <PageHeader
        title={ts("seller.orders.title")}
        description={ts("seller.returns.pageDescription")}
      />
      <HubSearch id="orders-q" defaultValue={q} className="mb-4 md:hidden" />
      <OrderTabs current="returns" counts={{ returns: waiting || null }} />
      <div className="mt-4 mb-3 flex flex-wrap items-center gap-3">
        <nav aria-label={ts("seller.orders.tab.returns")} className="inline-flex rounded-sm border border-line p-0.5">
          {(["open", "done"] as const).map((v) => (
            <Link
              key={v}
              href={`/orders?tab=returns&view=${v}`}
              aria-current={v === view ? "page" : undefined}
              className={cn(
                "inline-flex h-9 items-center rounded-xs px-3 text-body-sm",
                v === view ? "bg-navy font-semibold text-white" : "text-ink-2 hover:text-ink",
              )}
            >
              {v === "open" ? ts("seller.returns.open") : ts("seller.returns.closed")}
            </Link>
          ))}
        </nav>
        <p className="text-caption text-ink-3" aria-live="polite">
          {ts("seller.returns.count", { count: returns.length })}
        </p>
      </div>
      {returns.length === 0 ? (
        <div className="rounded-sm border border-line bg-surface">
          <Empty
            icon={<Receipt size={24} aria-hidden />}
            title={
              q
                ? ts("seller.returns.noMatch")
                : view === "open"
                  ? ts("seller.returns.noOpen")
                  : ts("seller.returns.noClosed")
            }
            body={
              view === "open" ? ts("seller.returns.openBody") : ts("seller.returns.closedBody")
            }
          />
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {returns.map((r) => (
            <li key={r.id}>
              <ReturnCard ret={r} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
