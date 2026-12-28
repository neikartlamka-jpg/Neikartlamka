import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { Tag } from "@phosphor-icons/react/ssr";
import type { AdminBrandRow } from "@toumun/contracts";
import { AddBrandButton, BrandActions, BrandLogo } from "@/components/catalogue-brands";
import {
  Empty,
  FilterTabs,
  PageHeader,
  Pagination,
  rowClass,
  SearchForm,
  Table,
  withParams,
} from "@/components/ui";
import { date } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.route.brands.title") };

const PAGE_SIZE = 25;

/** "Looks like Samsung (12), SAMSUNG (1)": other brands with the same-looking name. */
function Lookalikes({ b }: { b: AdminBrandRow }) {
  if (!b.lookalikes.length) return <span className="text-ink-3">—</span>;
  return (
    <span className="text-body-sm text-warning">
      {ta("admin.cat.brand.looksLike", {
        names: b.lookalikes.map((l) => `${l.name} (${l.productCount})`).join(", "),
      })}
    </span>
  );
}

export default async function BrandsPage({ searchParams }: PageProps<"/catalogue/brands">) {
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const dup = sp.view === "duplicates";
  const page = Math.min(1000, Math.max(1, Number(sp.page) || 1));
  const api = await userApi();
  const [r, otherTab] = await Promise.all([
    api.admin.catalog.brands({ q: q || undefined, duplicatesOnly: dup, page, pageSize: PAGE_SIZE }),
    api.admin.catalog.brands({ q: q || undefined, duplicatesOnly: !dup, page: 1, pageSize: 10 }),
  ]);
  const current = { q: q || undefined, view: dup ? "duplicates" : undefined };
  const totals = dup
    ? { all: otherTab.total, dup: r.total }
    : { all: r.total, dup: otherTab.total };

  return (
    <>
      <PageHeader {...routeHeader("brands")} actions={<AddBrandButton />} />
      <div className="min-w-0 rounded-md border border-line bg-surface">
        <div className="flex flex-col gap-3 px-4 pt-3 lg:flex-row lg:items-end lg:justify-between">
          <FilterTabs
            label={ta("admin.cat.brand.tabs")}
            tabs={[
              {
                href: withParams("/catalogue/brands", current, {
                  view: undefined,
                  page: undefined,
                }),
                label: ta("admin.cat.brand.tab.all"),
                count: totals.all,
                current: !dup,
              },
              {
                href: withParams("/catalogue/brands", current, {
                  view: "duplicates",
                  page: undefined,
                }),
                label: ta("admin.cat.brand.tab.duplicates"),
                count: totals.dup,
                current: dup,
                urgent: true,
              },
            ]}
          />
          <div className="pb-3 lg:w-80 lg:shrink-0">
            <SearchForm
              action="/catalogue/brands"
              q={q}
              placeholder={ta("admin.cat.brand.find")}
              keep={{ view: current.view }}
            />
          </div>
        </div>
        {dup && r.items.length ? (
          <p className="border-t border-line bg-warning-subtle/50 px-4 py-2.5 text-body-sm text-ink-2">
            {ta("admin.cat.brand.duplicatesHint")}
          </p>
        ) : null}

        {r.items.length === 0 ? (
          <div className="border-t border-line">
            <Empty
              icon={<Tag size={40} aria-hidden />}
              title={
                q
                  ? ta("admin.cat.noMatch", { q })
                  : dup
                    ? ta("admin.cat.brand.empty.dupTitle")
                    : ta("admin.cat.brand.empty.title")
              }
              body={
                q
                  ? ta("admin.cat.brand.empty.searchBody")
                  : dup
                    ? ta("admin.cat.brand.empty.dupBody")
                    : ta("admin.cat.brand.empty.body")
              }
            />
          </div>
        ) : (
          <>
            <div className="border-t border-line max-md:hidden">
              <Table
                caption={ta("admin.route.brands.title")}
                head={
                  <>
                    <th scope="col">{ta("admin.cat.brand.col.brand")}</th>
                    <th scope="col" className="text-right">
                      {ta("admin.cat.brand.col.products")}
                    </th>
                    <th scope="col">{ta("admin.cat.brand.col.lookalikes")}</th>
                    <th scope="col" className="max-lg:hidden">
                      {ta("admin.cat.brand.col.added")}
                    </th>
                    <th scope="col" className="text-right">
                      <span className="sr-only">{ta("admin.common.actions")}</span>
                    </th>
                  </>
                }
              >
                {r.items.map((b) => (
                  <tr key={b.id} className={rowClass}>
                    <td>
                      <div className="flex min-w-0 items-center gap-3">
                        <BrandLogo brand={b} />
                        <div className="min-w-0">
                          <p className="font-medium break-words text-ink">{b.name}</p>
                          <p className="font-mono max-w-56 truncate text-caption text-ink-3">
                            /{b.slug}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="num text-right">{b.productCount.toLocaleString("en-IN")}</td>
                    <td className="max-w-72">
                      <Lookalikes b={b} />
                    </td>
                    <td className="whitespace-nowrap text-ink-2 max-lg:hidden">
                      {date(b.createdAt)}
                    </td>
                    <td className="text-right">
                      <BrandActions brand={b} />
                    </td>
                  </tr>
                ))}
              </Table>
            </div>
            <ul
              aria-label={ta("admin.route.brands.title")}
              className="divide-y divide-line border-t border-line md:hidden"
            >
              {r.items.map((b) => (
                <li key={b.id} className="flex flex-col gap-2 px-4 py-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <BrandLogo brand={b} className="w-12" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words text-ink">{b.name}</p>
                      <p className="num text-caption text-ink-2">
                        {ta("admin.cat.brand.products", { count: b.productCount })}
                      </p>
                      {b.lookalikes.length ? (
                        <p className="mt-1 break-words">
                          <Lookalikes b={b} />
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <BrandActions brand={b} />
                </li>
              ))}
            </ul>
            {r.total > r.pageSize ? (
              <Pagination
                page={r.page}
                pageSize={r.pageSize}
                total={r.total}
                hrefFor={(p) =>
                  withParams("/catalogue/brands", current, { page: p > 1 ? p : undefined })
                }
              />
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
