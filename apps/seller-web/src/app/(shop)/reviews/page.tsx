import type { Metadata } from "next";
import { ChatCircleText, Star } from "@phosphor-icons/react/ssr";
import { ts } from "@toumun/i18n/seller";
import { Stars } from "@toumun/ui-web";
import { formatDate } from "@toumun/utils/date";
import { ShareBar } from "@/components/charts";
import { Chip, Empty, LinkTabs, PageHeader, Panel } from "@/components/hub";
import { ReviewReply } from "@/components/review-reply";
import { ReviewReport } from "@/components/review-report";
import { requirePermission, userApi } from "@/lib/session";

export const metadata: Metadata = { title: ts("seller.reviews.title") };

export default async function ReviewsPage({ searchParams }: PageProps<"/reviews">) {
  await requirePermission("catalog");
  const sp = await searchParams;
  const show = sp.show === "unanswered" ? "unanswered" : "all";
  const all = await (await userApi()).reviews.list({});
  const unanswered = all.filter((r) => !r.sellerReply);
  const reviews = show === "unanswered" ? unanswered : all;
  const avg = all.length ? all.reduce((n, r) => n + r.rating, 0) / all.length : 0;
  const dist = [5, 4, 3, 2, 1].map((s) => ({ s, n: all.filter((r) => r.rating === s).length }));

  return (
    <div>
      <PageHeader
        title={ts("seller.reviews.title")}
        description={ts("seller.reviews.description")}
      />
      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)] lg:items-start">
        <Panel title={ts("seller.reviews.rating")} id="rating" bodyClassName="p-4">
          {all.length ? (
            <>
              <p className="flex items-baseline gap-2">
                <span className="text-display font-semibold text-ink tabular-nums">
                  {avg.toFixed(1)}
                </span>
                <span className="text-body-sm text-ink-2">{ts("seller.reviews.outOf5")}</span>
              </p>
              <Stars value={Math.round(avg)} />
              <p className="mt-1 text-caption text-ink-3">
                {ts("seller.reviews.count", { count: all.length })}
              </p>
              <ul className="mt-4 flex flex-col gap-1.5">
                {dist.map(({ s, n }) => (
                  <li key={s} className="flex items-center gap-2 text-caption text-ink-2">
                    <span className="inline-flex w-7 items-center gap-0.5 tabular-nums">
                      {s}
                      <Star size={11} weight="fill" aria-hidden className="text-ink-3" />
                    </span>
                    <ShareBar pct={(n / all.length) * 100} className="flex-1" />
                    <span className="w-6 text-right tabular-nums">{n}</span>
                    <span className="sr-only">
                      {" "}
                      {ts("seller.reviews.distribution", { count: n, stars: s })}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-body-sm text-ink-2">{ts("seller.reviews.noneYetPeriod")}</p>
          )}
        </Panel>

        <div className="rounded-sm border border-line bg-surface">
          <LinkTabs
            label={ts("seller.reviews.show")}
            current={show}
            className="mx-0 px-4 md:px-4"
            items={[
              { key: "all", label: ts("seller.common.all"), href: "/reviews", count: all.length },
              {
                key: "unanswered",
                label: ts("seller.reviews.needsReply"),
                href: "/reviews?show=unanswered",
                count: unanswered.length,
                urgent: true,
              },
            ]}
          />
          {reviews.length === 0 ? (
            <Empty
              icon={<ChatCircleText size={24} aria-hidden />}
              title={
                show === "unanswered"
                  ? ts("seller.reviews.allReplied")
                  : ts("seller.reviews.noneYet")
              }
              body={
                show === "unanswered"
                  ? ts("seller.reviews.allRepliedBody")
                  : ts("seller.reviews.emptyBody")
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {reviews.map((r) => (
                <li key={r.id} className="px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Stars value={r.rating} />
                    <span className="text-body-sm font-semibold text-ink">{r.authorName}</span>
                    {r.verified ? <Chip tone="navy">{ts("seller.reviews.verified")}</Chip> : null}
                    {!r.sellerReply ? <Chip tone="warning">{ts("seller.reviews.noReplyYet")}</Chip> : null}
                    <span className="ml-auto text-caption text-ink-3">
                      {formatDate(r.createdAt)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-caption text-ink-3">
                    {ts("seller.reviews.onProduct", { product: r.productTitle })}
                  </p>
                  {r.body ? <p className="max-w-3xl mt-2 text-body-sm text-ink">{r.body}</p> : null}
                  {r.sellerReply ? (
                    <div className="max-w-3xl mt-3 rounded-xs border-l-2 border-navy bg-canvas px-3 py-2">
                      <p className="text-caption font-medium text-ink-2">
                        {ts("seller.reviews.yourReply")}
                      </p>
                      <p className="text-body-sm text-ink">{r.sellerReply}</p>
                    </div>
                  ) : null}
                  <div className="max-w-3xl mt-2 flex flex-wrap items-start gap-x-1">
                    {/* One reply per review (the API refuses a second). */}
                    {!r.sellerReply ? <ReviewReply reviewId={r.id} /> : null}
                    {r.reported ? (
                      <p className="inline-flex h-8 items-center text-caption text-ink-3">
                        {ts("seller.reviews.reported")}
                      </p>
                    ) : (
                      <ReviewReport reviewId={r.id} />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
