import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "@toumun/ui-web";
import { Megaphone } from "@phosphor-icons/react/ssr";
import { PROMOTION_STATUSES } from "@toumun/contracts";
import { PromotionDecision } from "@/components/decision-actions";
import { HelpLink } from "@/components/help-link";
import { PromotionEndEarly } from "@/components/marketing/promotion-end";
import {
  Chip,
  Empty,
  FilterTabs,
  PageHeader,
  PROMO_STATUS,
  Thumb,
  withParams,
} from "@/components/ui";
import { ago, date, money } from "@/lib/format";
import { rich } from "@/lib/rich";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("promotions") };

export default async function PromotionsPage({ searchParams }: PageProps<"/promotions">) {
  await requirePermission("marketing.manage");
  const sp = await searchParams;
  const status = PROMOTION_STATUSES.find((s) => s === sp.status);
  const { items, counts } = await (await userApi()).admin.promotions({ status });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const now = new Date().getTime();
  return (
    <>
      <PageHeader
        {...routeHeader("promotions")}
        description={ta("admin.promotions.description")}
        meta={<HelpLink article="seller-offers" topic={routeTitle("promotions")} />}
      />
      <div className="rounded-md border border-line bg-surface">
        <div className="px-4 pt-3">
          <FilterTabs
            label={ta("admin.promotions.statusFilter")}
            tabs={[undefined, ...PROMOTION_STATUSES].map((t) => ({
              href: withParams("/promotions", {}, { status: t }),
              label: t ? PROMO_STATUS[t]!.label : ta("admin.orders.quick.all"),
              count: t ? counts[t] : total,
              current: status === t,
              urgent: t === "pending_review",
            }))}
          />
        </div>
        {items.length === 0 ? (
          <Empty
            icon={<Megaphone size={40} aria-hidden />}
            title={ta("admin.promotions.empty")}
            body={ta("admin.promotions.emptyBody")}
          />
        ) : (
          <ul className="divide-y divide-line">
            {items.map((p) => {
              const s = PROMO_STATUS[p.status]!;
              // Price after the offer. A seller can send an offer deeper than the price: flag it, never show
              // a negative price.
              // `value` is basis points for percent offers (1000 = 10%), paise for flat ones (contracts/seller.ts).
              const after = (price: number) =>
                p.kind === "percent"
                  ? Math.round((price * (10_000 - p.value)) / 10_000)
                  : price - p.value;
              const tooDeep =
                (p.kind === "percent" && p.value >= 10_000) ||
                p.products.some((x) => x.pricePaise !== null && after(x.pricePaise) <= 0);
              return (
                <li key={p.id} className="flex flex-col gap-4 px-4 py-4 lg:flex-row lg:items-start">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-body font-semibold">{p.title}</p>
                      <Chip tone={s.tone}>{s.label}</Chip>
                      <span className="num rounded-xs bg-navy px-2 py-0.5 text-caption font-semibold text-white">
                        {p.kind === "percent"
                          ? ta("admin.promotions.percentOff", { value: p.value / 100 })
                          : ta("admin.promotions.amountOff", { amount: money(p.value) })}
                      </span>
                      {tooDeep ? <Chip tone="danger">{ta("admin.promotions.tooDeep")}</Chip> : null}
                    </div>
                    <p className="mt-1 text-body-sm text-ink-2">
                      {rich(
                        ta("admin.promotions.runs", {
                          start: date(p.startsAt),
                          end: date(p.endsAt),
                          sent: ago(p.createdAt),
                        }),
                        {
                          store: (
                            <Link
                              href={`/sellers/${p.sellerId}`}
                              className="font-medium text-ink hover:underline"
                            >
                              {p.storeName}
                            </Link>
                          ),
                        },
                      )}
                    </p>
                    {p.rejectReason ? (
                      <p className="mt-1 text-body-sm text-danger">
                        {ta("admin.promotions.reason", { reason: p.rejectReason })}
                      </p>
                    ) : null}
                    <ul className="mt-3 flex flex-wrap gap-2">
                      {p.products.slice(0, 8).map((x) => (
                        <li key={x.id}>
                          <Link
                            href={`/products/${x.id}`}
                            className="flex items-center gap-2 rounded-sm border border-line py-1 pr-3 pl-1 hover:border-control"
                          >
                            <Thumb imageKey={x.imageKey} size={32} />
                            <span className="max-w-48 truncate text-caption">{x.title}</span>
                            {x.pricePaise !== null ? (
                              <span
                                className={cn(
                                  "num text-caption",
                                  after(x.pricePaise) <= 0 ? "text-danger" : "text-ink-3",
                                )}
                              >
                                {money(x.pricePaise)} → {money(Math.max(0, after(x.pricePaise)))}
                              </span>
                            ) : null}
                          </Link>
                        </li>
                      ))}
                      {p.products.length > 8 ? (
                        <li className="self-center text-caption text-ink-3">
                          {ta("admin.promotions.more", { count: p.products.length - 8 })}
                        </li>
                      ) : null}
                    </ul>
                  </div>
                  {p.status === "pending_review" ? (
                    <div className="flex shrink-0 gap-2">
                      <PromotionDecision id={p.id} title={p.title} />
                    </div>
                  ) : p.status === "approved" && new Date(p.endsAt).getTime() > now ? (
                    <div className="flex shrink-0 gap-2">
                      <PromotionEndEarly id={p.id} title={p.title} store={p.storeName} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
