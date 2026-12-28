import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import { CaretRight } from "@phosphor-icons/react/ssr";
import { api } from "@/lib/api";
import { PageTransition } from "@/components/page-transition";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("footer.allCategories"), alternates: { canonical: "/categories" } };
}

export default async function CategoriesPage() {
  const [tree, t] = await Promise.all([api.catalog.categories({}), getT()]);
  const aisles = tree.reduce((n, c) => n + c.children.length, 0);
  return (
    <PageTransition>
    <div className="container-page flex flex-col gap-3 pt-2.5 sm:pt-3">
      <nav aria-label={t("web.browse.breadcrumb")}>
        <ol className="flex items-center gap-1 text-caption text-ink-2 sm:text-body-sm">
          <li>
            <Link href="/" className="hover:text-ink hover:underline">
              {t("nav.home")}
            </Link>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <span aria-current="page" className="text-ink">
              {t("footer.allCategories")}
            </span>
          </li>
        </ol>
      </nav>

      <header className="rounded-md bg-surface px-4 py-4 shadow-e1 ring-1 ring-line/70 sm:px-5">
        <h1 className="text-h2 font-semibold text-ink sm:text-h1">{t("footer.allCategories")}</h1>
        <p className="mt-1 text-body-sm text-ink-2 tabular-nums">
          {t("web.categories.intro", { departments: tree.length, aisles })}
        </p>
        <ul
          className="-mx-4 mt-3 flex scrollbar-none gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0"
          aria-label={t("web.categories.jump")}
        >
          {tree.map((c) => (
            <li key={c.id} className="shrink-0">
              <a
                href={`#dept-${c.slug}`}
                className="inline-flex h-9 items-center rounded-full border border-line px-3.5 text-body-sm font-medium text-ink hover:border-ink"
              >
                {c.name}
              </a>
            </li>
          ))}
        </ul>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {tree.map((c, i) => (
          <section
            key={c.id}
            id={`dept-${c.slug}`}
            aria-labelledby={`cat-${c.slug}`}
            className="flex scroll-mt-40 flex-col overflow-hidden rounded-md bg-surface shadow-e1 ring-1 ring-line/70"
          >
            <Link href={c.href} className="group relative block h-28 bg-sunken sm:h-32">
              {c.image ? (
                <Image
                  src={c.image.key}
                  alt=""
                  fill
                  priority={i < 4}
                  sizes="(min-width: 80rem) 300px, (min-width: 40rem) 50vw, 100vw"
                  className="object-cover"
                />
              ) : null}
              <span className="absolute inset-0 bg-linear-to-t from-ink/75 via-ink/15 to-transparent" />
              <h2
                id={`cat-${c.slug}`}
                className="absolute right-3 bottom-2.5 left-3 text-h3 font-semibold text-white group-hover:underline"
              >
                {c.name}
              </h2>
            </Link>
            <div className="flex flex-1 flex-col px-3 pt-1 pb-2">
              {c.children.length > 0 ? (
                <ul className="grid grid-cols-2 gap-x-3">
                  {c.children.map((k) => (
                    <li key={k.id}>
                      <Link
                        href={k.href}
                        className="flex min-h-10 items-center text-body-sm text-ink-2 hover:text-ink hover:underline"
                      >
                        {k.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Link
                href={c.href}
                className="mt-auto inline-flex h-10 items-center gap-1 self-start text-body-sm font-semibold text-navy hover:underline"
              >
                {t("web.categories.shopAll", { name: c.name.toLowerCase() })} <CaretRight size={14} weight="bold" aria-hidden />
              </Link>
            </div>
          </section>
        ))}
      </div>
    </div>
    </PageTransition>
  );
}
