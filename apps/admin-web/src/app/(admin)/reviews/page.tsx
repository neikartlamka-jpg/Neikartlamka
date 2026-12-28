import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Flag } from "@phosphor-icons/react/ssr";
import { REVIEW_REPORT_REASON_LABEL, REVIEW_REPORT_STATUSES } from "@toumun/contracts";
import type { ReactNode } from "react";
import { cn, Stars } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { HideReviewButton, KeywordManager } from "@/components/review-moderation";
import { ReviewDecision, ReviewPhotoModeration } from "@/components/review-decision";
import { Chip, Empty, FilterTabs, PageHeader, withParams } from "@/components/ui";
import { ago } from "@/lib/format";
import { rich } from "@/lib/rich";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.nav.reviews") };

const TAB_LABEL = {
  open: ta("admin.reviews.tab.open"),
  upheld: ta("admin.reviews.tab.upheld"),
  dismissed: ta("admin.reviews.tab.dismissed"),
};

const VIEWS = ["reported", "flagged", "words"] as const;
type View = (typeof VIEWS)[number];

export default async function ReviewReportsPage({ searchParams }: PageProps<"/reviews">) {
  const sp = await searchParams;
  const view: View = VIEWS.find((v) => v === sp.view) ?? "reported";
  const api = (await userApi()).admin;
  const status = REVIEW_REPORT_STATUSES.find((s) => s === sp.status) ?? "open";
  const [reports, flagged, words] = await Promise.all([
    api.reviewReports({ status }),
    view === "words" ? null : api.reviewModeration.flagged({}).catch(() => null),
    view === "words" ? api.reviewModeration.keywords({}) : null,
  ]);
  const { items, counts } = reports;
  return (
    <>
      <PageHeader
        title={ta("admin.nav.reviews")}
        description={ta("admin.reviews.description")}
        meta={<HelpLink article="reviews" topic={ta("admin.nav.reviews")} />}
      />
      <nav aria-label={ta("admin.rmod.views")} className="mb-4 flex flex-wrap gap-1.5">
        {VIEWS.map((v) => (
          <Link
            key={v}
            href={withParams("/reviews", {}, { view: v === "reported" ? undefined : v })}
            aria-current={view === v ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-body-sm",
              view === v
                ? "border-navy bg-navy-subtle font-semibold text-navy"
                : "border-line bg-surface text-ink-2 hover:border-control",
            )}
          >
            {ta(`admin.rmod.view.${v}`)}
            {v === "reported" && counts.open ? (
              <span className="num rounded-full bg-navy px-1.5 text-micro font-semibold text-white">
                {counts.open}
              </span>
            ) : null}
            {v === "flagged" && flagged?.items.length ? (
              <span className="num rounded-full bg-warning px-1.5 text-micro font-semibold text-white">
                {flagged.items.length}
              </span>
            ) : null}
          </Link>
        ))}
      </nav>
      {view === "words" && words ? (
        <section
          className="rounded-md border border-line bg-surface p-4"
          aria-labelledby="words-title"
        >
          <h2 id="words-title" className="text-body font-semibold">
            {ta("admin.rmod.wordsTitle")}
          </h2>
          <p className="mt-1 mb-4 text-body-sm text-ink-2">{ta("admin.rmod.wordsBody")}</p>
          <KeywordManager words={words} />
        </section>
      ) : view === "flagged" ? (
        <section
          className="rounded-md border border-line bg-surface"
          aria-label={ta("admin.rmod.view.flagged")}
        >
          <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
            {ta("admin.rmod.flaggedBody")}
          </p>
          {!flagged?.items.length ? (
            <Empty
              icon={<Flag size={40} aria-hidden />}
              title={ta("admin.rmod.flaggedEmpty")}
              body={ta("admin.rmod.flaggedEmptyBody")}
              action={
                <Link
                  href="/reviews?view=words"
                  className="text-body-sm font-medium text-navy hover:underline"
                >
                  {ta("admin.rmod.editWords")}
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-line">
              {flagged.items.map((r) => (
                <li
                  key={r.reviewId}
                  className="flex flex-col gap-4 px-4 py-4 lg:flex-row lg:items-start"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Stars value={r.rating} />
                      <span className="text-body-sm font-semibold">{r.authorName}</span>
                      {r.matched.map((w) => (
                        <Chip key={w} tone="warning">
                          {ta("admin.rmod.matched", { word: w })}
                        </Chip>
                      ))}
                      <span className="text-caption text-ink-3">
                        {ta("admin.reviews.written", { ago: ago(r.createdAt) })}
                      </span>
                    </div>
                    <p className="mt-1 text-body-sm text-ink-2">
                      {rich(ta("admin.reviews.onProduct", { store: r.storeName }), {
                        product: (
                          <Link
                            href={`/products/${r.product.id}`}
                            className="font-medium text-ink hover:underline"
                          >
                            {r.product.title}
                          </Link>
                        ),
                      })}
                    </p>
                    <blockquote className="max-w-3xl mt-2 rounded-xs border-l-2 border-warning/60 bg-canvas px-3 py-2 text-body-sm break-words text-ink">
                      {highlight(r.body, r.matched)}
                    </blockquote>
                    {r.sellerReply ? (
                      <p className="max-w-3xl mt-2 text-body-sm text-ink-2">
                        <span className="font-medium text-ink">
                          {ta("admin.reviews.shopReply")}
                        </span>{" "}
                        {r.sellerReply}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <HideReviewButton
                      reviewId={r.reviewId}
                      product={r.product.title}
                      hidden={r.status === "hidden"}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <div className="rounded-md border border-line bg-surface">
          <div className="px-4 pt-3">
            <FilterTabs
              label={ta("admin.reviews.statusFilter")}
              tabs={REVIEW_REPORT_STATUSES.map((t) => ({
                href: withParams("/reviews", {}, { status: t === "open" ? undefined : t }),
                label: TAB_LABEL[t],
                count: counts[t],
                current: status === t,
                urgent: t === "open",
              }))}
            />
          </div>
          {items.length === 0 ? (
            <Empty
              icon={<Flag size={40} aria-hidden />}
              title={status === "open" ? ta("admin.reviews.emptyOpen") : ta("admin.reviews.empty")}
              body={ta("admin.reviews.emptyBody")}
            />
          ) : (
            <ul className="divide-y divide-line">
              {items.map((r) => {
                const state =
                  r.reviewStatus === "hidden" ? "hidden" : status === "open" ? "open" : "kept";
                return (
                  <li
                    key={r.reviewId}
                    className="flex flex-col gap-4 px-4 py-4 lg:flex-row lg:items-start"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Stars value={r.rating} />
                        <span className="text-body-sm font-semibold">{r.authorName}</span>
                        {r.verified ? (
                          <Chip tone="navy">{ta("admin.reviews.verified")}</Chip>
                        ) : null}
                        {r.reviewStatus === "hidden" ? (
                          <Chip tone="danger">{ta("admin.reviews.tab.upheld")}</Chip>
                        ) : null}
                        <span className="text-caption text-ink-3">
                          {ta("admin.reviews.written", { ago: ago(r.createdAt) })}
                        </span>
                      </div>
                      <p className="mt-1 text-body-sm text-ink-2">
                        {rich(ta("admin.reviews.onProduct", { store: r.storeName }), {
                          product: (
                            <Link
                              href={`/products/${r.product.id}`}
                              className="font-medium text-ink hover:underline"
                            >
                              {r.product.title}
                            </Link>
                          ),
                        })}
                      </p>
                      <blockquote className="max-w-3xl mt-2 rounded-xs border-l-2 border-line bg-canvas px-3 py-2 text-body-sm text-ink">
                        {r.body || (
                          <span className="text-ink-3">{ta("admin.reviews.ratingOnly")}</span>
                        )}
                      </blockquote>
                      {r.sellerReply ? (
                        <p className="max-w-3xl mt-2 text-body-sm text-ink-2">
                          <span className="font-medium text-ink">
                            {ta("admin.reviews.shopReply")}
                          </span>{" "}
                          {r.sellerReply}
                        </p>
                      ) : null}
                      <ReviewPhotoModeration photos={r.photos} product={r.product.title} />
                      <ul className="mt-3 flex flex-col gap-1.5">
                        {r.reports.map((rep) => (
                          <li
                            key={rep.id}
                            className="flex flex-wrap items-baseline gap-x-2 text-body-sm"
                          >
                            <Chip tone={rep.reporterRole === "seller" ? "info" : "neutral"}>
                              {rep.reporterRole === "seller"
                                ? ta("admin.orders.actor.seller")
                                : ta("admin.orders.actor.customer")}
                            </Chip>
                            <span className="font-medium">
                              {REVIEW_REPORT_REASON_LABEL[rep.reason]}
                            </span>
                            {rep.note ? <span className="text-ink-2">“{rep.note}”</span> : null}
                            <span className="text-caption text-ink-3">{ago(rep.createdAt)}</span>
                          </li>
                        ))}
                      </ul>
                      {r.decisionNote ? (
                        <p className="mt-2 text-body-sm text-ink-2">
                          {ta("admin.reviews.decisionNote", { note: r.decisionNote })}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <ReviewDecision
                        reviewId={r.reviewId}
                        product={r.product.title}
                        state={state}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/** Marks the matched words in the review text (whole words, any case). */
function highlight(text: string, words: string[]): ReactNode {
  if (!words.length) return text;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`\\b(${esc.join("|")})\\b`, "gi");
  return text.split(re).map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-xs bg-warning-subtle px-0.5 font-medium text-ink">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
