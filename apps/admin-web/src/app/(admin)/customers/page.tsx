import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ShieldCheck } from "@phosphor-icons/react/ssr";
import { CUSTOMER_FILTERS, type CustomerFilter } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { Chip, FilterTabs, Monogram, PageHeader, withParams } from "@/components/ui";
import { ago, date, money } from "@/lib/format";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { getStaff } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.customers.title") };

const FILTER_LABEL: Record<CustomerFilter, string> = {
  all: ta("admin.cust.filter.all"),
  blocked: ta("admin.cust.filter.blocked"),
  cod_blocked: ta("admin.cust.filter.codBlocked"),
  test: ta("admin.cust.filter.test"),
  staff: ta("admin.cust.filter.staff"),
};

const ROLE_LABEL: Record<string, string> = {
  seller: ta("admin.cust.role.seller"),
  rider: ta("admin.cust.role.rider"),
  support: ta("admin.cust.role.support"),
  finance: ta("admin.cust.role.finance"),
  catalog: ta("admin.cust.role.catalog"),
  admin: ta("admin.cust.role.admin"),
  superadmin: ta("admin.role.superadmin"),
};

export default async function CustomersPage({ searchParams }: PageProps<"/customers">) {
  const params = tableParams(await searchParams);
  const filter: CustomerFilter = CUSTOMER_FILTERS.find((f) => f === params.filter) ?? "all";
  const page = Math.min(1000, Math.max(1, Number(params.page) || 1));
  const [staff, r] = await Promise.all([
    getStaff(),
    (await userApi()).admin.customers({
      q: params.q?.slice(0, 80) || undefined,
      filter: filter === "all" ? undefined : filter,
      page,
      pageSize: 25,
    }),
  ]);
  const tabBase = { ...params, filter: undefined, page: undefined };

  const rows: Row[] = r.items.map((c) => ({
    id: c.id,
    href: `/customers/${c.id}`,
    label: c.name,
    tone: c.banned ? "danger" : c.codBlocked ? "warning" : undefined,
    cells: {
      name: (
        <span className="flex min-w-0 items-center gap-3">
          <Monogram name={c.name} className="max-md:hidden" />
          <span className="min-w-0">
            <Link
              href={`/customers/${c.id}`}
              className="block truncate font-medium text-ink hover:text-navy hover:underline"
            >
              {c.name}
            </Link>
            {c.email ? (
              <span className="num block truncate text-caption text-ink-3">{c.email}</span>
            ) : null}
          </span>
        </span>
      ),
      phone: <span className="num whitespace-nowrap text-ink-2">{c.phone ?? "—"}</span>,
      orders: c.orders,
      spent: c.spentPaise ? money(c.spentPaise) : "—",
      last: c.lastOrderAt ? (
        ago(c.lastOrderAt)
      ) : (
        <span className="text-ink-3">{ta("admin.customers.never")}</span>
      ),
      joined: date(c.joinedAt),
      status: (
        <span className="flex flex-wrap gap-1">
          {c.banned ? <Chip tone="danger">{ta("admin.customers.blocked")}</Chip> : null}
          {c.codBlocked ? <Chip tone="warning">{ta("admin.customers.codBlocked")}</Chip> : null}
          {c.isTestUser ? <Chip tone="info">{ta("admin.cust.testAccount")}</Chip> : null}
          {c.roles
            .filter((x) => x !== "customer")
            .map((x) => (
              <Chip key={x} tone="navy">
                {ROLE_LABEL[x] ?? x}
              </Chip>
            ))}
          {!c.banned && !c.codBlocked && !c.isTestUser && c.roles.every((x) => x === "customer") ? (
            <Chip tone="success">{ta("admin.cust.active")}</Chip>
          ) : null}
        </span>
      ),
    },
  }));

  return (
    <>
      <PageHeader
        {...routeHeader("customers")}
        meta={<HelpLink article="customers" topic={ta("admin.route.customers.title")} />}
        actions={
          can(staff, "customers.manage") ? (
            <Link href="/customers/data-requests" className={buttonClass({ variant: "secondary" })}>
              <ShieldCheck size={18} aria-hidden />
              {ta("admin.route.dataRequests.title")}
            </Link>
          ) : null
        }
      />
      <DataTable
        id="customers"
        caption={ta("admin.cust.list.caption", { filter: FILTER_LABEL[filter] })}
        path="/customers"
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.cust.list.filters")}
            tabs={CUSTOMER_FILTERS.map((f) => ({
              href: withParams("/customers", tabBase, { filter: f === "all" ? undefined : f }),
              label: FILTER_LABEL[f],
              current: filter === f,
            }))}
          />
        }
        search={{ placeholder: ta("admin.cust.list.search") }}
        columns={[
          { key: "name", header: ta("admin.orders.col.customer"), primary: true, width: "28%" },
          { key: "phone", header: ta("admin.cust.col.phone") },
          { key: "orders", header: ta("admin.nav.orders"), numeric: true },
          { key: "spent", header: ta("admin.customers.col.spent"), numeric: true },
          { key: "last", header: ta("admin.customers.col.lastOrder") },
          { key: "joined", header: ta("admin.sellers.col.joined"), hidden: true },
          { key: "status", header: ta("admin.customers.col.account") },
        ]}
        rows={rows}
        pagination={{ page: r.page, pageSize: r.pageSize, total: r.total }}
        empty={
          filter === "all"
            ? { title: ta("admin.customers.empty"), body: ta("admin.cust.list.emptyBody") }
            : {
                title: ta("admin.cust.list.emptyTab", { filter: FILTER_LABEL[filter] }),
                body: ta("admin.cust.list.emptyTabBody"),
              }
        }
        emptyFiltered={{
          title: ta("admin.cust.list.noMatch"),
          body: ta("admin.customers.emptySearchBody"),
        }}
      />
    </>
  );
}
