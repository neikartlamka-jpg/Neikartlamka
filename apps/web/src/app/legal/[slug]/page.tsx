import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";
import { CaretRight, Lifebuoy, Warning } from "@phosphor-icons/react/ssr";
import { safe } from "@toumun/api-client";
import { formatDate } from "@toumun/utils/date";
import { api } from "@/lib/api";
import { Markdown } from "@/lib/markdown";
import { getT } from "@/lib/prefs";

const NAV = [
  ["terms", "footer.terms"],
  ["privacy", "footer.privacy"],
  ["returns", "footer.returnsRefunds"],
  ["shipping", "web.legal.shipping"],
  ["cancellation", "web.legal.cancellation"],
  ["grievance", "footer.grievance"],
  ["ranking", "footer.ranking"],
  ["dark-patterns", "web.legal.darkPatterns"],
  ["credits", "footer.credits"],
] as const;

interface Credit {
  key: string;
  page: string;
  source: string;
  photographer: string;
}

const loadCredits = cache(async (): Promise<Credit[]> => {
  const file = path.join(process.cwd(), "../../docs/design/demo-photo-credits.json");
  return JSON.parse(await readFile(file, "utf8")) as Credit[];
});

const load = cache(async (slug: string) => {
  if (slug === "credits")
    return {
      title: (await getT())("footer.credits"),
      updatedAt: null,
      credits: await loadCredits(),
      bodyMd: null,
      inForce: true,
    };
  const { data, error } = await safe(api.content.page({ slug }));
  return error
    ? null
    : {
        title: data.title,
        updatedAt: data.updatedAt,
        bodyMd: data.bodyMd,
        credits: null,
        inForce: data.inForce,
      };
});

export async function generateMetadata({ params }: PageProps<"/legal/[slug]">): Promise<Metadata> {
  const d = await load((await params).slug);
  const { slug } = await params;
  return d
    ? { title: d.title, alternates: { canonical: `/legal/${slug}` } }
    : { title: (await getT())("web.legal.notFound") };
}

export default async function LegalPage({ params }: PageProps<"/legal/[slug]">) {
  const { slug } = await params;
  if (!/^[a-z-]{1,40}$/.test(slug)) notFound();
  const d = await load(slug);
  if (!d) notFound();
  const t = await getT();

  const navKey = NAV.find(([s]) => s === slug)?.[1];
  const current = navKey ? t(navKey) : d.title;

  return (
    <div className="container-page flex flex-col gap-3 pt-2.5 sm:pt-3">
      <nav aria-label={t("web.legal.breadcrumb")}>
        <ol className="flex items-center gap-1 text-caption text-ink-2 sm:text-body-sm">
          <li>
            <Link href="/" className="hover:text-ink hover:underline">
              {t("nav.home")}
            </Link>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <span>{t("web.legal.policies")}</span>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <span aria-current="page" className="text-ink">
              {current}
            </span>
          </li>
        </ol>
      </nav>

      {/* Phones: policies as a scrolling chip row */}
      <nav
        aria-label={t("web.legal.policies")}
        className="-mx-4 scrollbar-none overflow-x-auto px-4 lg:hidden"
      >
        <ul className="flex gap-1.5">
          {NAV.map(([s, label]) => (
            <li key={s} className="shrink-0">
              <Link
                href={`/legal/${s}`}
                aria-current={s === slug ? "page" : undefined}
                className="inline-flex h-9 items-center rounded-full border border-line bg-surface px-3.5 text-body-sm font-medium text-ink hover:border-ink aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-white"
              >
                {t(label)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[16rem_minmax(0,1fr)] lg:items-start">
        <aside className="hidden flex-col gap-3 lg:sticky lg:top-[121px] lg:flex">
          <nav
            aria-label={t("web.legal.policies")}
            className="rounded-md bg-surface p-2 shadow-e1 ring-1 ring-line/70"
          >
            <p className="px-2.5 pt-1.5 pb-2 text-body-sm font-semibold text-ink">
              {t("web.legal.policies")}
            </p>
            <ul>
              {NAV.map(([s, label]) => (
                <li key={s}>
                  <Link
                    href={`/legal/${s}`}
                    aria-current={s === slug ? "page" : undefined}
                    className="flex h-10 items-center rounded-sm border-l-2 border-transparent px-2.5 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink aria-[current=page]:border-navy aria-[current=page]:bg-navy-subtle aria-[current=page]:font-semibold aria-[current=page]:text-navy"
                  >
                    {t(label)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <HelpBox />
        </aside>

        <article className="rounded-md bg-surface px-4 py-5 shadow-e1 ring-1 ring-line/70 sm:px-8 sm:py-8">
          <header className="border-b border-line pb-4">
            <h1 className="text-h1 font-semibold text-balance text-ink md:text-display">
              {d.title}
            </h1>
            {d.inForce ? null : (
              <div
                role="note"
                className="mt-3 flex items-start gap-2 rounded-md bg-warning-subtle px-3 py-2.5 text-body-sm text-ink ring-1 ring-warning/40"
              >
                <Warning
                  size={18}
                  weight="bold"
                  aria-hidden
                  className="mt-0.5 shrink-0 text-warning"
                />
                <span>
                  <strong className="font-semibold">{t("web.legal.draftTitle")}</strong>{" "}
                  {t("web.legal.draftBody")}
                </span>
              </div>
            )}
            {d.updatedAt ? (
              <p className="mt-1.5 text-body-sm text-ink-3">
                {t("web.legal.updated", { date: formatDate(d.updatedAt) })}
              </p>
            ) : null}
          </header>
          <div className="mt-6 max-w-[70ch] text-body text-pretty text-ink-2">
            {d.bodyMd ? <Markdown source={d.bodyMd} /> : null}
            {d.credits ? (
              <>
                <p>{t("web.legal.creditsIntro")}</p>
                <ul className="mt-6 divide-y divide-line border-y border-line">
                  {d.credits.map((c) => (
                    <li
                      key={c.key}
                      className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3 text-body-sm"
                    >
                      <span className="text-ink">{c.photographer}</span>
                      <a
                        href={c.page}
                        rel="noopener noreferrer"
                        className="text-navy underline underline-offset-2 hover:no-underline"
                      >
                        {c.source}
                      </a>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        </article>
        <div className="lg:hidden">
          <HelpBox />
        </div>
      </div>
    </div>
  );
}

async function HelpBox() {
  const t = await getT();
  return (
    <section
      aria-label={t("web.legal.needHelp")}
      className="rounded-md bg-navy-subtle p-4 text-body-sm text-ink-2"
    >
      <p className="flex items-center gap-2 font-semibold text-ink">
        <Lifebuoy size={18} aria-hidden className="text-navy" /> {t("web.legal.question")}
      </p>
      <p className="mt-1">{t("web.legal.questionBody")}</p>
      <Link
        href="/legal/grievance"
        className="mt-2 inline-flex h-10 items-center font-semibold text-navy hover:underline"
      >
        {t("web.legal.contactGrievance")}
      </Link>
    </section>
  );
}
