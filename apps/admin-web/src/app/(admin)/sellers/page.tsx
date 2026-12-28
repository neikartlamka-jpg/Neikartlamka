import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ClipboardText, Storefront, UserPlus } from "@phosphor-icons/react/ssr";
import { ADMIN_SELLER_STATUSES, type AdminSellerStatus } from "@toumun/contracts";
import { buttonClass } from "@toumun/ui-web";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { StaffMarker } from "@/components/seller-shared";
import {
  FilterTabs,
  Monogram,
  PageHeader,
  SELLER_STATUS,
  SellerChip,
  withParams,
} from "@/components/ui";
import { ago, date, moneyShort, phone } from "@/lib/format";
import { can, routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.sellers.title") };

/** Tabs in the client's words: All, Pending, Under review, Corrections needed, Approved, Suspended, Rejected. */
const TABS: (AdminSellerStatus | undefined)[] = [
  undefined,
  "draft",
  "kyc_pending",
  "needs_changes",
  "active",
  "suspended",
  "rejected",
];
const QUEUED = ["draft", "kyc_pending", "needs_changes"] as const;

export default async function SellersPage({ searchParams }: PageProps<"/sellers">) {
  const staff = await requirePermission("sellers.view");
  const params = tableParams(await searchParams);
  const q = params.q?.trim().slice(0, 80) || undefined;
  const status = ADMIN_SELLER_STATUSES.find((s) => s === params.status);
  const api = (await userApi()).admin;

  // admin.sellers doesn't say who filled an application in; the queue does, for the statuses it covers.
  const queued = QUEUED.filter((s) => !status || status === s);
  const [{ items, counts }, ...queues] = await Promise.all([
    api.sellers({ status, q }),
    ...queued.map((s) => api.sellerAdmin.queue({ status: s }).catch(() => ({ items: [] }))),
  ]);
  const byStaff = new Set(
    queues.flatMap((r) => r.items.filter((i) => i.registeredByStaff).map((i) => i.id)),
  );
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const waiting = counts.kyc_pending;
  const review = can(staff, "sellers.review");
  const tabBase = { ...params, status: undefined };
  const label = (t: AdminSellerStatus | undefined) =>
    t ? SELLER_STATUS[t]!.label : ta("admin.sel.list.all");

  const rows: Row[] = items.map((s) => {
    const name = s.storeName ?? s.displayName;
    return {
      id: s.id,
      href: `/sellers/${s.id}`,
      label: name,
      tone:
        s.status === "suspended" ? "danger" : s.status === "kyc_pending" ? "warning" : undefined,
      cells: {
        shop: (
          <span className="flex min-w-0 items-center gap-3">
            <Monogram name={name} className="max-md:hidden" />
            <span className="min-w-0">
              <Link
                href={`/sellers/${s.id}`}
                className="block truncate font-medium text-ink hover:text-navy hover:underline"
              >
                {name}
              </Link>
              <span className="block truncate text-caption text-ink-3">
                {s.locality ? `${s.legalName}, ${s.locality}` : s.legalName}
              </span>
            </span>
          </span>
        ),
        owner: (
          <span className="block min-w-0">
            <span className="block truncate">{s.ownerName}</span>
            <span className="num block text-caption whitespace-nowrap text-ink-3">
              {phone(s.ownerPhone)}
            </span>
          </span>
        ),
        status: (
          <span className="flex flex-wrap gap-1.5">
            <SellerChip status={s.status} />
            {byStaff.has(s.id) ? <StaffMarker /> : null}
            {s.isPlatformOwned ? (
              <span className="self-center text-caption text-ink-3">
                {ta("admin.sellers.ownStore")}
              </span>
            ) : null}
          </span>
        ),
        products: s.productCount,
        sales: s.gmvPaise ? moneyShort(s.gmvPaise) : "—",
        papers: s.documentCount ? (
          ta("admin.sellers.papersUploaded", { count: s.documentCount })
        ) : (
          <span className="text-ink-3">{ta("admin.sellers.papersNone")}</span>
        ),
        when:
          s.submittedAt && (s.status === "kyc_pending" || s.status === "needs_changes") ? (
            <span className="whitespace-nowrap" suppressHydrationWarning>
              {ta("admin.sel.list.sent", { ago: ago(s.submittedAt) })}
            </span>
          ) : (
            <span className="whitespace-nowrap">{date(s.createdAt)}</span>
          ),
      },
    };
  });

  return (
    <>
      <PageHeader
        {...routeHeader("sellers")}
        meta={<HelpLink article="sellers" topic={ta("admin.route.sellers.title")} />}
        actions={
          review ? (
            <>
              <Link href="/sellers/new" className={buttonClass({ variant: "secondary" })}>
                <UserPlus size={18} aria-hidden />
                {ta("admin.route.sellerNew.title")}
              </Link>
              {waiting ? (
                <Link href="/sellers/approvals" className={buttonClass({ variant: "primary" })}>
                  <ClipboardText size={18} aria-hidden />
                  {ta("admin.sel.list.reviewN", { count: waiting })}
                </Link>
              ) : null}
            </>
          ) : null
        }
      />
      <DataTable
        id="sellers"
        exportKind="sellers"
        caption={ta("admin.sel.list.caption", { status: label(status) })}
        path="/sellers"
        params={params}
        tabs={
          <FilterTabs
            label={ta("admin.sellers.statusFilter")}
            tabs={TABS.map((t) => ({
              href: withParams("/sellers", tabBase, { status: t }),
              label: label(t),
              count: t ? counts[t] : total,
              current: status === t,
              urgent: t === "kyc_pending" && counts.kyc_pending > 0,
            }))}
          />
        }
        search={{ placeholder: ta("admin.sellers.searchPlaceholder") }}
        columns={[
          { key: "shop", header: ta("admin.sellers.col.shop"), primary: true, width: "30%" },
          { key: "owner", header: ta("admin.sellers.col.owner") },
          { key: "status", header: ta("admin.orders.col.status") },
          { key: "products", header: ta("admin.catalogue.products"), numeric: true },
          { key: "sales", header: ta("admin.trend.sales"), numeric: true },
          { key: "papers", header: ta("admin.kyc.papers"), hidden: true },
          {
            key: "when",
            header:
              status === "kyc_pending" || status === "needs_changes"
                ? ta("admin.sellers.col.submitted")
                : ta("admin.sellers.col.joined"),
            numeric: true,
          },
        ]}
        rows={rows}
        empty={
          status === "kyc_pending"
            ? {
                title: ta("admin.sellers.empty.applications"),
                body: ta("admin.sellers.empty.applicationsBody"),
                icon: <Storefront size={40} aria-hidden />,
              }
            : status
              ? {
                  title: ta("admin.sel.list.emptyTab", { status: label(status) }),
                  body: ta("admin.sel.list.emptyTabBody"),
                  icon: <Storefront size={40} aria-hidden />,
                }
              : {
                  title: ta("admin.sel.list.emptyAll"),
                  body: ta("admin.sel.list.emptyAllBody"),
                  icon: <Storefront size={40} aria-hidden />,
                  action: review ? (
                    <Link href="/sellers/new" className={buttonClass({ variant: "secondary" })}>
                      {ta("admin.route.sellerNew.title")}
                    </Link>
                  ) : undefined,
                }
        }
        emptyFiltered={{
          title: q ? ta("admin.sellers.empty.search", { q }) : ta("admin.sel.list.noMatch"),
          body: ta("admin.sel.list.noMatchBody"),
        }}
      />
    </>
  );
}
