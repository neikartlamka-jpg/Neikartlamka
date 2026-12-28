import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { CaretRight } from "@phosphor-icons/react/ssr";
import { safe } from "@toumun/api-client";
import { Listing } from "@/components/listing";
import { api } from "@/lib/api";
import { parseListing } from "@/lib/listing";
import { getPlace, pointOf } from "@/lib/location";
import { PageTransition } from "@/components/page-transition";
import { JsonLd, absoluteUrl, breadcrumbLd } from "@/lib/seo";
import { getT } from "@/lib/prefs";

export async function generateMetadata({ params }: PageProps<"/c/[...path]">): Promise<Metadata> {
  const { path } = await params;
  const [tree, t] = await Promise.all([api.catalog.categories({}), getT()]);
  const find = (nodes: typeof tree, depth: number): string | undefined => {
    const n = nodes.find((x) => x.slug === path[depth]);
    if (!n) return undefined;
    return depth === path.length - 1 ? n.name : find(n.children, depth + 1);
  };
  const name = find(tree, 0);
  return {
    title: name ?? t("web.category.title"),
    description: name ? t("web.category.description", { name }) : undefined,
    // Sorted, filtered and paged views all point at the plain category page.
    alternates: name ? { canonical: absoluteUrl(`/c/${path.join("/")}`) } : undefined,
  };
}

export default async function CategoryPage({ params, searchParams }: PageProps<"/c/[...path]">) {
  const [{ path }, sp, place, t] = await Promise.all([params, searchParams, getPlace(), getT()]);
  if (path.length > 4 || path.some((s) => !/^[a-z0-9-]{1,60}$/.test(s))) notFound();
  const f = parseListing(sp);
  const { data, error } = await safe(
    api.catalog.category({
      path,
      point: pointOf(place),
      sort: f.sort,
      filters: f.filters,
      cursor: f.cursor,
      limit: 24,
    }),
  );
  if (error) notFound();
  const base = data.category.href;

  return (
    <PageTransition>
      <>
        <JsonLd data={breadcrumbLd(data.breadcrumbs)} />
        <Listing
          base={base}
          sp={sp}
          count={{ path, point: pointOf(place) }}
          facets={data.facets}
          page={data.page}
          empty={t("web.category.empty")}
          title={
            <>
              <nav aria-label={t("web.browse.breadcrumb")}>
                <ol className="flex flex-wrap items-center gap-1 text-caption text-ink-2 sm:text-body-sm">
                  <li>
                    <Link href="/" className="hover:text-ink hover:underline">
                      {t("nav.home")}
                    </Link>
                  </li>
                  {data.breadcrumbs.slice(0, -1).map((b) => (
                    <li key={b.href} className="flex items-center gap-1">
                      <CaretRight size={12} aria-hidden className="text-ink-3" />
                      <Link href={b.href} className="hover:text-ink hover:underline">
                        {b.name}
                      </Link>
                    </li>
                  ))}
                </ol>
              </nav>
              <h1 className="mt-1 text-h2 font-semibold text-ink sm:text-h1">
                {data.category.name}
              </h1>
            </>
          }
          intro={
            data.children.length > 0 ? (
              <ul
                className="-mx-3 mt-3 flex scrollbar-none gap-2 overflow-x-auto px-3 pb-1 sm:-mx-5 sm:px-5 md:mx-0 md:flex-wrap md:px-0"
                aria-label={t("web.category.subcategories")}
              >
                {data.children.map((c) => (
                  <li key={c.id} className="shrink-0">
                    <Link
                      href={c.href}
                      className="flex h-11 items-center gap-2 rounded-full border border-line bg-surface pr-4 pl-1 text-body-sm font-medium text-ink transition-colors hover:border-navy hover:bg-navy-subtle"
                    >
                      <span className="relative size-9 overflow-hidden rounded-full bg-sunken">
                        {c.image ? (
                          <Image
                            src={c.image.key}
                            alt=""
                            fill
                            sizes="36px"
                            className="object-cover"
                          />
                        ) : null}
                      </span>
                      {c.name}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null
          }
        />
      </>
    </PageTransition>
  );
}
