import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { CaretLeft, CaretRight, ChatCircleText } from "@phosphor-icons/react/ssr";
import { safe } from "@toumun/api-client";
import { formatDate } from "@toumun/utils/date";
import { buttonClass } from "@toumun/ui-web";
import Link from "@/components/link";
import { PageTransition } from "@/components/page-transition";
import { api } from "@/lib/api";
import { Markdown } from "@/lib/markdown";
import { getT } from "@/lib/prefs";

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";
const SLUG = /^[a-z0-9-]{1,60}$/;

type Params = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const audienceOf = (sp: Record<string, string | string[] | undefined>) =>
  sp.for === "seller" ? ("seller" as const) : ("customer" as const);

const load = cache(async (audience: "customer" | "seller", slug: string) =>
  SLUG.test(slug) ? (await safe(api.content.helpArticle({ audience, slug }))).data : null,
);

export async function generateMetadata({ params, searchParams }: Params): Promise<Metadata> {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const audience = audienceOf(sp);
  const a = await load(audience, slug);
  if (!a) return { title: (await getT())("web.legal.notFound") };
  return {
    title: a.title,
    alternates: { canonical: audience === "seller" ? `/help/${slug}?for=seller` : `/help/${slug}` },
  };
}

/** One published help article (Website → Help articles), Markdown rendered as safe React elements. */
export default async function HelpArticlePage({ params, searchParams }: Params) {
  const [{ slug }, sp, t] = await Promise.all([params, searchParams, getT()]);
  const audience = audienceOf(sp);
  const a = await load(audience, slug);
  if (!a) notFound();
  const suffix = audience === "seller" ? "?for=seller" : "";

  return (
    <PageTransition>
      <div className="container-page max-w-5xl flex flex-col gap-3 pt-2.5 sm:pt-4">
        <nav aria-label={t("web.legal.breadcrumb")}>
          <Link
            href="/help"
            className="inline-flex h-10 items-center gap-1 text-body-sm font-medium text-navy hover:underline"
          >
            <CaretLeft size={14} weight="bold" aria-hidden /> {t("web.help.article.back")}
          </Link>
        </nav>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
          <article className={`${PANEL} min-w-0 px-4 py-5 sm:px-8 sm:py-8`}>
            <header className="border-b border-line pb-4">
              <p className="tracking-wide text-caption font-semibold text-ink-3 uppercase">
                {a.category}
              </p>
              <h1 className="mt-1 text-h2 font-semibold text-balance text-ink sm:text-h1">
                {a.title}
              </h1>
              <p className="mt-1.5 text-body-sm text-ink-3">
                {t("web.help.article.updated", { date: formatDate(a.updatedAt) })}
              </p>
            </header>
            <div className="mt-6 max-w-[70ch] text-body text-pretty break-words text-ink-2">
              <Markdown source={a.bodyMd} />
            </div>
          </article>

          <aside className="flex flex-col gap-3 lg:sticky lg:top-[121px]">
            {a.related.length > 0 ? (
              <section aria-labelledby="related-h" className={`${PANEL} p-4`}>
                <h2 id="related-h" className="text-body font-semibold text-ink">
                  {t("web.help.article.related")}
                </h2>
                <ul className="mt-1 divide-y divide-line">
                  {a.related.map((r) => (
                    <li key={r.slug}>
                      <Link
                        href={`/help/${r.slug}${suffix}`}
                        className="group flex min-h-11 items-center gap-2 py-2"
                      >
                        <span className="min-w-0 flex-1 text-body-sm text-ink group-hover:underline">
                          {r.title}
                        </span>
                        <CaretRight size={14} aria-hidden className="shrink-0 text-ink-3" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
            <section aria-labelledby="still-h" className="rounded-md bg-navy-subtle p-4">
              <h2 id="still-h" className="flex items-center gap-2 text-body font-semibold text-ink">
                <ChatCircleText size={20} aria-hidden className="text-navy" />{" "}
                {t("web.help.article.stillNeed")}
              </h2>
              <Link
                href="/help#report"
                className={`${buttonClass({ variant: "secondary", size: "md" })} mt-3 w-full`}
              >
                {t("web.help.article.report")}
              </Link>
            </section>
          </aside>
        </div>
      </div>
    </PageTransition>
  );
}
