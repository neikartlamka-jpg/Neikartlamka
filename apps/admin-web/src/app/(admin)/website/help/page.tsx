import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Lifebuoy, Plus } from "@phosphor-icons/react/ssr";
import { HELP_AUDIENCES, HELP_STATES, type HelpAudience } from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { Empty, FilterTabs, PageHeader, SearchForm, withParams } from "@/components/ui";
import { HelpList } from "@/components/website/help-list";
import { routeHeader, routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("help") };

const AUDIENCE_LABEL: Record<HelpAudience, string> = {
  customer: ta("admin.helpArticles.audience.customer"),
  seller: ta("admin.helpArticles.audience.seller"),
};
const STATE_LABEL: Record<(typeof HELP_STATES)[number], string> = {
  published: ta("admin.helpArticles.state.published"),
  draft: ta("admin.helpArticles.state.drafts"),
  archived: ta("admin.helpArticles.state.archived"),
};

export default async function HelpArticlesPage({ searchParams }: PageProps<"/website/help">) {
  await requirePermission("marketing.manage");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const audience: HelpAudience = HELP_AUDIENCES.find((a) => a === one(sp.audience)) ?? "customer";
  const state = HELP_STATES.find((s) => s === one(sp.state));
  const q = one(sp.q)?.trim().slice(0, 80) || undefined;

  const r = await (await userApi()).admin.helpArticles({ audience, state, q });
  // "All" means everything that isn't archived.
  const items = state ? r.items : r.items.filter((a) => !a.archivedAt);
  const current = { audience: audience === "customer" ? undefined : audience, state, q };
  const allCount = (r.counts.published ?? 0) + (r.counts.draft ?? 0);
  const reorderable = !state && !q;

  return (
    <>
      <PageHeader
        {...routeHeader("help")}
        meta={<HelpLink article="help-articles" topic={routeTitle("help")} />}
        actions={
          <Link
            href={`/website/help/new${audience === "seller" ? "?audience=seller" : ""}`}
            className={buttonClass()}
          >
            <Plus size={18} weight="bold" aria-hidden />
            {ta("admin.helpArticles.new")}
          </Link>
        }
      />
      <div className="min-w-0 rounded-md border border-line bg-surface">
        <div className="px-4 pt-1">
          <FilterTabs
            label={ta("admin.helpArticles.audienceFilter")}
            tabs={HELP_AUDIENCES.map((a) => ({
              href: withParams("/website/help", {}, { audience: a === "customer" ? undefined : a }),
              label: AUDIENCE_LABEL[a],
              current: a === audience,
            }))}
          />
        </div>
        <div className="flex flex-col gap-3 border-b border-line px-4 py-3 md:flex-row md:items-center">
          <nav aria-label={ta("admin.helpArticles.stateFilter")} className="min-w-0">
            <ul className="flex flex-wrap gap-1.5">
              {[undefined, ...HELP_STATES].map((s) => {
                const on = s === state;
                return (
                  <li key={s ?? "all"}>
                    <Link
                      href={withParams("/website/help", current, { state: s })}
                      aria-current={on ? "page" : undefined}
                      className={cn(
                        "inline-flex h-11 items-center gap-2 rounded-full border px-3.5 text-body-sm whitespace-nowrap transition-colors",
                        on
                          ? "border-ink bg-ink font-medium text-white"
                          : "border-line text-ink-2 hover:border-control hover:text-ink",
                      )}
                    >
                      {s ? STATE_LABEL[s] : ta("admin.helpArticles.state.all")}
                      <span className={cn("num text-caption", on ? "text-white/80" : "text-ink-3")}>
                        {(s ? (r.counts[s] ?? 0) : allCount).toLocaleString("en-IN")}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="md:ml-auto md:w-72">
            <SearchForm
              action="/website/help"
              q={q}
              placeholder={ta("admin.helpArticles.search")}
              keep={{ audience: current.audience, state }}
            />
          </div>
        </div>
        {!reorderable && items.length > 1 ? (
          <p className="border-b border-line px-4 py-2 text-caption text-ink-3">
            {ta("admin.helpArticles.reorderHint")}
          </p>
        ) : null}
        {items.length === 0 ? (
          q || state ? (
            <Empty
              title={ta("admin.helpArticles.noMatch")}
              body={ta("admin.common.tryAnotherFilter")}
              action={
                <Link
                  href={withParams("/website/help", {}, { audience: current.audience })}
                  className={buttonClass({ variant: "secondary" })}
                >
                  {ta("admin.helpArticles.showAll")}
                </Link>
              }
            />
          ) : (
            <Empty
              icon={<Lifebuoy size={40} aria-hidden />}
              title={ta("admin.helpArticles.empty", { audience: AUDIENCE_LABEL[audience] })}
              body={ta("admin.helpArticles.emptyBody")}
            />
          )
        ) : (
          <HelpList items={items} audience={audience} reorderable={reorderable} />
        )}
      </div>
    </>
  );
}
