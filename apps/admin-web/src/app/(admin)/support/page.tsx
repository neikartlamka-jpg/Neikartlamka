import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Lifebuoy, WarningCircle } from "@phosphor-icons/react/ssr";
import { TICKET_STATUSES } from "@toumun/contracts";
import { KindChip, OverdueChip, TICKET_LABEL, TicketChip } from "@/components/support";
import {
  Chip,
  Empty,
  FilterTabs,
  PageHeader,
  rowClass,
  SearchForm,
  Table,
  withParams,
} from "@/components/ui";
import { errorMessage } from "@/lib/client-api";
import { ago, dateTime, phone } from "@/lib/format";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.nav.support") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: string | string[] | undefined) =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;

export default async function SupportPage({ searchParams }: PageProps<"/support">) {
  const sp = await searchParams;
  // Deep link from the support email: /support?ticket=<id>
  const ticket = str(sp.ticket);
  if (ticket && UUID.test(ticket)) redirect(`/support/${ticket}`);

  const status = TICKET_STATUSES.find((s) => s === sp.status);
  const q = str(sp.q)?.slice(0, 80);
  const r = await (
    await userApi()
  ).admin
    .supportTickets({ status, q })
    .then((data) => ({ ok: true as const, data }))
    .catch((e: unknown) => ({
      ok: false as const,
      message: errorMessage(e, ta("admin.support.loadFailedBody")),
    }));

  const counts = r.ok ? r.data.counts : null;
  const total = counts ? TICKET_STATUSES.reduce((a, s) => a + (counts[s] ?? 0), 0) : undefined;
  const overdue = r.ok ? r.data.items.filter((t) => t.overdue).length : 0;

  return (
    <>
      <PageHeader
        title={ta("admin.nav.support")}
        description={ta("admin.support.description")}
        meta={
          overdue ? (
            <Chip tone="danger">{ta("admin.support.overdueCount", { count: overdue })}</Chip>
          ) : null
        }
      />
      <div className="rounded-md border border-line bg-surface">
        <div className="flex flex-col gap-3 px-4 pt-3">
          <SearchForm
            action="/support"
            q={q}
            placeholder={ta("admin.support.searchPlaceholder")}
            keep={{ status }}
          />
          <FilterTabs
            label={ta("admin.support.statusFilter")}
            tabs={[undefined, ...TICKET_STATUSES].map((t) => ({
              href: withParams("/support", { q }, { status: t }),
              label: t ? TICKET_LABEL[t] : ta("admin.orders.quick.all"),
              count: t ? counts?.[t] : total,
              current: status === t,
              urgent: t === "open",
            }))}
          />
        </div>
        {!r.ok ? (
          <Empty
            icon={<WarningCircle size={40} aria-hidden />}
            title={ta("admin.support.loadFailed")}
            body={r.message}
            action={
              <Link
                href={withParams("/support", { q }, { status })}
                className="text-body-sm font-medium text-navy hover:underline"
              >
                {ta("admin.common.tryAgain")}
              </Link>
            }
          />
        ) : r.data.items.length === 0 ? (
          <Empty
            icon={<Lifebuoy size={40} aria-hidden />}
            title={q ? ta("admin.support.empty.search") : ta("admin.support.empty.none")}
            body={q ? ta("admin.support.empty.searchBody") : ta("admin.support.empty.noneBody")}
          />
        ) : (
          <Table
            caption={ta("admin.support.caption")}
            head={
              <>
                <th scope="col">{ta("admin.support.col.ticket")}</th>
                <th scope="col">{ta("admin.support.col.subject")}</th>
                <th scope="col" className="max-md:hidden">
                  {ta("admin.orders.col.customer")}
                </th>
                <th scope="col" className="max-xl:hidden">
                  {ta("admin.orders.col.order")}
                </th>
                <th scope="col">{ta("admin.orders.col.status")}</th>
                <th scope="col" className="text-right">
                  {ta("admin.products.col.updated")}
                </th>
              </>
            }
          >
            {r.data.items.map((t) => (
              <tr key={t.id} className={rowClass}>
                <td className="whitespace-nowrap">
                  <Link
                    href={`/support/${t.id}`}
                    className="num font-medium hover:text-navy hover:underline"
                  >
                    {t.ticketNo}
                  </Link>
                  <p className="text-caption text-ink-3">{dateTime(t.createdAt)}</p>
                </td>
                <td className="max-w-80">
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/support/${t.id}`}
                      className="truncate font-medium hover:underline"
                    >
                      {t.subject}
                    </Link>
                    <KindChip kind={t.kind} />
                  </div>
                  <p className="line-clamp-1 text-caption text-ink-3">
                    {t.preview}
                    {t.messageCount > 1
                      ? ` · ${ta("admin.support.messageCount", { count: t.messageCount })}`
                      : ""}
                  </p>
                </td>
                <td className="max-md:hidden">
                  {t.customer ? (
                    <>
                      <p className="truncate">
                        {t.customer.name || ta("admin.orders.actor.customer")}
                      </p>
                      <p className="num text-caption text-ink-3">
                        {t.customer.phone ? phone(t.customer.phone) : (t.customer.email ?? "—")}
                      </p>
                    </>
                  ) : (
                    <span className="text-ink-3">—</span>
                  )}
                </td>
                <td className="max-xl:hidden">
                  {t.order ? (
                    <Link
                      href={`/orders/${t.order.id}`}
                      className="num text-ink-2 hover:text-navy hover:underline"
                    >
                      {t.order.subOrderNo}
                    </Link>
                  ) : (
                    <span className="text-ink-3">—</span>
                  )}
                </td>
                <td>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <TicketChip status={t.status} />
                    {t.overdue ? <OverdueChip /> : null}
                  </div>
                </td>
                <td className="text-right whitespace-nowrap text-ink-2">{ago(t.updatedAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </>
  );
}
