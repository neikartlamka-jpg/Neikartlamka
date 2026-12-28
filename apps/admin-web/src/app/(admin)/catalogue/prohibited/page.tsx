import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Prohibit, ShieldWarning } from "@phosphor-icons/react/ssr";
import { SECOND_HAND_PROHIBITED, type ProhibitedRow } from "@toumun/contracts";
import { AddKeywordButton, KeywordActions } from "@/components/catalogue-prohibited";
import { Chip, Empty, PageHeader, Panel } from "@/components/ui";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.route.prohibited.title") };

function KeywordList({ rows, scope }: { rows: ProhibitedRow[]; scope: ProhibitedRow["scope"] }) {
  if (!rows.length)
    return (
      <Empty
        icon={<Prohibit size={36} aria-hidden />}
        title={scope === "all" ? ta("admin.cat.kw.all.empty") : ta("admin.cat.kw.sh.empty")}
        body={ta("admin.cat.kw.emptyBody")}
      />
    );
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li
          key={r.id}
          className="hover:bg-row-hover grid grid-cols-1 gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_10rem_auto] md:items-center"
        >
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2">
              <span
                className={
                  r.isActive
                    ? "font-medium break-words text-ink"
                    : "font-medium break-words text-ink-3"
                }
              >
                {r.keyword}
              </span>
              {r.isActive ? (
                <Chip tone="success">{ta("admin.cat.kw.statusActive")}</Chip>
              ) : (
                <Chip>{ta("admin.cat.kw.statusPaused")}</Chip>
              )}
            </p>
            {r.reason ? (
              <p className="mt-0.5 text-caption break-words text-ink-2">{r.reason}</p>
            ) : null}
          </div>
          <p className="text-body-sm md:text-right">
            {r.matches ? (
              <Link
                href={`/products?filter=flagged&q=${encodeURIComponent(r.keyword)}`}
                className="font-medium text-navy underline-offset-2 hover:underline"
              >
                {ta("admin.cat.kw.matches", { count: r.matches })}
              </Link>
            ) : (
              <span className="text-ink-3">{ta("admin.cat.kw.noMatches")}</span>
            )}
          </p>
          <KeywordActions row={r} />
        </li>
      ))}
    </ul>
  );
}

/** Prohibited items (phase2plan.md 4.3): words that hold a listing for review. */
export default async function ProhibitedPage() {
  const rows = await (await userApi()).admin.catalog.prohibited({});
  const sort = (a: ProhibitedRow, b: ProhibitedRow) =>
    Number(b.isActive) - Number(a.isActive) || a.keyword.localeCompare(b.keyword);
  const all = rows.filter((r) => r.scope === "all").sort(sort);
  const secondHand = rows.filter((r) => r.scope === "second_hand").sort(sort);
  const flagged = rows.reduce((n, r) => n + (r.isActive ? r.matches : 0), 0);

  return (
    <>
      <PageHeader {...routeHeader("prohibited")} actions={<AddKeywordButton />} />
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-3 rounded-md border border-line bg-surface px-4 py-3.5 sm:flex-row sm:items-start">
          <ShieldWarning size={22} aria-hidden className="mt-0.5 shrink-0 text-navy" />
          <div className="min-w-0 flex-1">
            <p className="text-body-sm font-medium text-ink">{ta("admin.cat.kw.howTitle")}</p>
            <p className="max-w-3xl mt-0.5 text-body-sm text-ink-2">{ta("admin.cat.kw.howBody")}</p>
          </div>
          <Link
            href="/products/approvals"
            className="inline-flex h-11 shrink-0 items-center self-start rounded-sm px-1 text-body-sm font-medium text-navy underline-offset-2 hover:underline sm:h-auto"
          >
            {flagged ? ta("admin.cat.kw.queueCount", { count: flagged }) : ta("admin.cat.kw.queue")}
          </Link>
        </div>

        <Panel
          id="kw-all"
          title={ta("admin.cat.kw.all.heading", { count: all.length })}
          action={
            <AddKeywordButton scope="all" variant="ghost" label={ta("admin.cat.kw.addShort")} />
          }
          bodyClassName="p-0"
        >
          <p className="border-b border-line px-4 py-2.5 text-caption text-ink-3">
            {ta("admin.cat.kw.all.hint")}
          </p>
          <KeywordList rows={all} scope="all" />
        </Panel>

        <Panel
          id="kw-sh"
          title={ta("admin.cat.kw.sh.heading", { count: secondHand.length })}
          action={
            <AddKeywordButton
              scope="second_hand"
              variant="ghost"
              label={ta("admin.cat.kw.addShort")}
            />
          }
          bodyClassName="p-0"
        >
          <div className="border-b border-line px-4 py-2.5">
            <p className="text-caption text-ink-3">{ta("admin.cat.kw.sh.hint")}</p>
            <ul
              aria-label={ta("admin.cat.kw.sh.listLabel")}
              className="mt-2 flex flex-wrap gap-1.5"
            >
              {SECOND_HAND_PROHIBITED.map((x) => (
                <li key={x} className="rounded-xs bg-sunken px-2 py-0.5 text-caption text-ink-2">
                  {x}
                </li>
              ))}
            </ul>
          </div>
          <KeywordList rows={secondHand} scope="second_hand" />
        </Panel>
      </div>
    </>
  );
}
