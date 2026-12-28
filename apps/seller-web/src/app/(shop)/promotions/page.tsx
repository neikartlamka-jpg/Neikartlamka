import type { Metadata } from "next";
import { ScrollRegion } from "@/components/scroll-region";
import { Megaphone } from "@phosphor-icons/react/ssr";
import type { PromotionRow } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { cn } from "@toumun/ui-web";
import { formatDate } from "@toumun/utils/date";
import { Chip, Empty, PageHeader, Panel, td, th, type ChipTone } from "@/components/hub";
import { PausePromotion, PromotionForm } from "@/components/promotion-form";
import { money } from "@/lib/format";
import { requirePermission, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.promotions.title") };

const STATUS: Record<PromotionRow["status"], [string, ChipTone]> = {
  pending_review: [ts("seller.promotions.status.pending"), "warning"],
  approved: [ts("seller.promotions.status.approved"), "success"],
  rejected: [ts("seller.promotions.status.rejected"), "danger"],
  ended: [ts("seller.promotions.status.ended"), "neutral"],
};
const GROUPS = [
  {
    key: "running",
    title: ts("seller.promotions.group.running"),
    empty: ts("seller.promotions.group.runningEmpty"),
  },
  {
    key: "upcoming",
    title: ts("seller.promotions.group.upcoming"),
    empty: ts("seller.promotions.group.upcomingEmpty"),
  },
  {
    key: "ended",
    title: ts("seller.promotions.group.ended"),
    empty: ts("seller.promotions.group.endedEmpty"),
  },
] as const;
type Group = (typeof GROUPS)[number]["key"];

/** Running: approved and inside its dates. Upcoming: waiting for approval, or approved and not started. Ended: the rest. */
function groupOf(p: PromotionRow, now: number): Group {
  const starts = Date.parse(p.startsAt);
  const ends = Date.parse(p.endsAt);
  if (p.status === "ended" || p.status === "rejected" || ends <= now) return "ended";
  if (p.status === "approved" && starts <= now) return "running";
  return "upcoming";
}

function groupPromotions(promos: PromotionRow[]) {
  const now = Date.now();
  const grouped = new Map<Group, PromotionRow[]>(GROUPS.map((g) => [g.key, []]));
  for (const p of promos) grouped.get(groupOf(p, now))!.push(p);
  return grouped;
}

const off = (p: PromotionRow) =>
  p.kind === "percent"
    ? ts("seller.promotions.percentOff", { pct: p.value / 100 })
    : ts("seller.promotions.amountOff", { amount: money(p.value) });

export default async function PromotionsPage() {
  await requirePermission("catalog");
  const api = await userApi();
  const [promos, products] = await Promise.all([
    api.promotions.list({}),
    api.seller.products({ q: "", filter: "all" }),
  ]);
  const grouped = groupPromotions(promos);
  const totalSales = promos.reduce((n, p) => n + p.salesPaise, 0);
  const totalUnits = promos.reduce((n, p) => n + p.unitsSold, 0);
  return (
    <div>
      <PageHeader
        title={ts("seller.promotions.title")}
        description={ts("seller.promotions.description")}
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
        <Panel
          title={ts("seller.promotions.yourOffers")}
          id="offers"
          description={
            promos.length
              ? ts("seller.promotions.soldSummary", {
                  count: totalUnits,
                  amount: money(totalSales),
                })
              : undefined
          }
        >
          {promos.length === 0 ? (
            <Empty
              icon={<Megaphone size={24} aria-hidden />}
              title={ts("seller.promotions.emptyTitle")}
              body={ts("seller.promotions.emptyBody")}
            />
          ) : (
            <div className="flex flex-col divide-y divide-line">
              {GROUPS.map((g) => (
                <section
                  key={g.key}
                  aria-labelledby={`offers-${g.key}`}
                  className="py-3 first:pt-0"
                >
                  <h3
                    id={`offers-${g.key}`}
                    className="px-4 pb-2 text-body-sm font-semibold text-ink"
                  >
                    {g.title}{" "}
                    <span className="font-normal text-ink-3">({grouped.get(g.key)!.length})</span>
                  </h3>
                  {grouped.get(g.key)!.length === 0 ? (
                    <p className="px-4 text-body-sm text-ink-3">{g.empty}</p>
                  ) : (
                    <OfferTable rows={grouped.get(g.key)!} caption={ts("seller.promotions.groupCaption", { group: g.title })} />
                  )}
                </section>
              ))}
            </div>
          )}
        </Panel>
        <div className="xl:sticky xl:top-20">
          <PromotionForm
            products={products
              .filter((p) => p.status === "active")
              .map((p) => ({ id: p.id, title: p.title }))}
          />
        </div>
      </div>
    </div>
  );
}

function OfferTable({ rows, caption }: { rows: PromotionRow[]; caption: string }) {
  return (
    <ScrollRegion className="overflow-x-auto" label={ts("seller.promotions.tableCaption", { caption })}>
      <table className="w-full min-w-[46rem] text-left text-body-sm">
        <caption className="sr-only">{ts("seller.promotions.tableCaption", { caption })}</caption>
        <thead>
          <tr>
            <th scope="col" className={th}>
              {ts("seller.promotions.col.offer")}
            </th>
            <th scope="col" className={th}>
              {ts("seller.promotions.col.dates")}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              {ts("seller.promotions.col.products")}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              {ts("seller.promotions.col.sold")}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              {ts("seller.promotions.col.sales")}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              {ts("seller.promotions.col.youGave")}
            </th>
            <th scope="col" className={th}>
              {ts("seller.promotions.col.status")}
            </th>
            <th scope="col" className={cn(th, "text-right")}>
              <span className="sr-only">{ts("seller.promotions.col.actions")}</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((p) => (
            <tr key={p.id} className="hover:bg-canvas">
              <th scope="row" className={cn(td, "font-normal")}>
                <span className="block font-semibold text-ink">{p.title}</span>
                <span className="block text-caption text-ink-2">{off(p)}</span>
                {p.rejectReason ? (
                  <span className="block text-caption text-danger">
                    {ts("seller.promotions.reason", { reason: p.rejectReason })}
                  </span>
                ) : null}
              </th>
              <td className={cn(td, "whitespace-nowrap text-ink-2")}>
                {formatDate(p.startsAt)}
                <span className="block text-caption text-ink-3">
                  {ts("seller.promotions.toDate", { date: formatDate(p.endsAt) })}
                </span>
              </td>
              <td className={cn(td, "text-right tabular-nums")}>{p.productCount}</td>
              <td className={cn(td, "text-right tabular-nums")}>{p.unitsSold}</td>
              <td className={cn(td, "text-right font-medium tabular-nums")}>
                {money(p.salesPaise)}
              </td>
              <td className={cn(td, "text-right text-ink-2 tabular-nums")}>
                {p.discountPaise ? money(p.discountPaise) : ts("seller.promotions.none")}
              </td>
              <td className={td}>
                <Chip tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Chip>
              </td>
              <td className={cn(td, "text-right")}>
                {p.status === "pending_review" || p.status === "approved" ? (
                  <PausePromotion id={p.id} />
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}
