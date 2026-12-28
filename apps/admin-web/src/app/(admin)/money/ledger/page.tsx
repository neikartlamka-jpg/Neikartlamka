import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { BookOpenText, Storefront, X } from "@phosphor-icons/react/ssr";
import { JOURNAL_KINDS } from "@toumun/contracts";
import { DataTable, tableParams } from "@/components/data-table";
import { KpiRow, KpiTile } from "@/components/kpi";
import { accountName, isoDateOr, kpiMoney } from "@/components/money/books";
import { MoneyNav } from "@/components/money/money-nav";
import { Amount, journalKindLabel, pageOf, Stack } from "@/components/money/shared";
import { Chip, FilterTabs, PageHeader, Panel, withParams } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.ledger.title") };

const PATH = "/money/ledger";
const PAGE_SIZE = 25;

export default async function LedgerPage({ searchParams }: PageProps<"/money/ledger">) {
  await requirePermission("money.view");
  const params = tableParams(await searchParams);
  const view = params.view === "sellers" ? "sellers" : "journal";
  const page = pageOf(params.page);
  const account = params.account && params.account.length <= 80 ? params.account : undefined;
  const kind = JOURNAL_KINDS.find((k) => k === params.kind);
  const q = params.q?.trim().slice(0, 80) || undefined;
  const api = (await userApi()).admin.money;
  const [books, journal, sellers] = await Promise.all([
    api.ledgerAccounts({}),
    view === "journal"
      ? api.journal({
          account,
          kind,
          q,
          from: isoDateOr(params.from),
          to: isoDateOr(params.to),
          page,
          pageSize: PAGE_SIZE,
        })
      : null,
    view === "sellers" ? api.sellerAccounts({ q, page, pageSize: PAGE_SIZE }) : null,
  ]);

  return (
    <>
      <PageHeader
        title={ta("admin.money.ledger.title")}
        description={ta("admin.money.ledger.desc")}
        crumbs={[{ label: ta("admin.route.money.title"), href: "/money" }]}
      />
      <MoneyNav current="ledger" />

      <KpiRow className="mb-5">
        <KpiTile
          label={ta("admin.money.ledger.kpi.debits")}
          value={kpiMoney(books.debitsPaise)}
          hint={money(books.debitsPaise)}
        />
        <KpiTile
          label={ta("admin.money.ledger.kpi.credits")}
          value={kpiMoney(books.creditsPaise)}
          hint={money(books.creditsPaise)}
        />
        <KpiTile
          label={ta("admin.money.ledger.kpi.books")}
          value={
            books.balanced
              ? ta("admin.money.ledger.kpi.balanced")
              : ta("admin.money.ledger.kpi.unbalanced")
          }
          tone={books.balanced ? "success" : "danger"}
          hint={
            books.balanced
              ? ta("admin.money.ledger.kpi.balancedHint")
              : ta("admin.money.ledger.kpi.unbalancedHint")
          }
        />
        <KpiTile
          label={ta("admin.money.ledger.kpi.entries")}
          value={books.entries.toLocaleString("en-IN")}
        />
      </KpiRow>

      <Panel
        title={ta("admin.money.ledger.accounts.title")}
        className="mb-5 [&_[data-density]]:rounded-none [&_[data-density]]:border-0"
        bodyClassName="p-0"
      >
        {books.accounts.length === 0 ? (
          <p className="px-4 py-6 text-body-sm text-ink-3">
            {ta("admin.money.ledger.accounts.empty")}
          </p>
        ) : (
          <ul
            className="grid divide-y divide-line/70 sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-3"
            aria-label={ta("admin.money.ledger.accounts.caption")}
          >
            {books.accounts.map((a) => {
              const on = account === a.code;
              return (
                <li key={a.code} className="min-w-0 sm:border-b sm:border-line/70">
                  <Link
                    href={withParams(PATH, {}, { account: on ? undefined : a.code })}
                    aria-current={on ? "true" : undefined}
                    title={ta("admin.money.ledger.accounts.filter")}
                    className={`hover:bg-row-hover flex min-h-14 items-center justify-between gap-3 px-4 py-2.5 transition-colors ${on ? "bg-navy-subtle" : ""}`}
                  >
                    <Stack
                      main={<span className="font-medium text-ink">{accountName(a.code)}</span>}
                      sub={
                        a.code === "seller_payable"
                          ? `${ta(`admin.money.ledger.type.${a.type}`)} · ${ta("admin.money.ledger.accounts.sellers", { count: a.accounts })}`
                          : ta(`admin.money.ledger.type.${a.type}`)
                      }
                    />
                    <Amount paise={a.balancePaise} strong className="shrink-0 text-body-sm" />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {account && view === "journal" ? (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-body-sm text-ink-2">
          <Chip tone="navy">
            {ta("admin.money.ledger.filteredBy", { account: accountName(account) })}
          </Chip>
          <Link
            href={PATH}
            className="inline-flex min-h-11 items-center gap-1 rounded-sm px-2 text-navy hover:underline"
          >
            <X size={14} aria-hidden />
            {ta("admin.money.ledger.clearAccount")}
          </Link>
        </p>
      ) : null}

      <>
        {journal ? (
          <DataTable
            id="money-journal"
            caption={ta("admin.money.ledger.journal.caption")}
            path={PATH}
            params={params}
            exportKind="money_journal"
            tabs={<ViewTabs view={view} />}
            search={{ placeholder: ta("admin.money.ledger.journal.search") }}
            filters={[
              {
                type: "select",
                key: "kind",
                label: ta("admin.money.ledger.journal.kind"),
                options: JOURNAL_KINDS.map((k) => ({ value: k, label: journalKindLabel(k) })),
              },
              {
                type: "date-range",
                key: "dates",
                label: ta("admin.money.common.dates"),
                fromKey: "from",
                toKey: "to",
              },
            ]}
            columns={[
              { key: "ref", header: ta("admin.money.ledger.journal.col.ref"), primary: true },
              { key: "kind", header: ta("admin.money.ledger.journal.col.kind") },
              { key: "memo", header: ta("admin.money.ledger.journal.col.memo") },
              { key: "amount", header: ta("admin.money.ledger.journal.col.amount"), numeric: true },
              {
                key: "lines",
                header: ta("admin.money.ledger.journal.col.lines"),
                numeric: true,
                hidden: true,
              },
              { key: "when", header: ta("admin.money.ledger.journal.col.when") },
            ]}
            rows={journal.items.map((e) => ({
              id: e.id,
              href: `/money/ledger/${e.id}`,
              label: e.refLabel,
              cells: {
                ref: (
                  <Link
                    href={`/money/ledger/${e.id}`}
                    className="num font-medium text-ink hover:text-navy hover:underline"
                  >
                    {e.refLabel}
                  </Link>
                ),
                kind: (
                  <Chip
                    tone={
                      e.kind === "refund" || e.kind === "adjustment"
                        ? "warning"
                        : e.kind === "payout"
                          ? "navy"
                          : "neutral"
                    }
                  >
                    {journalKindLabel(e.kind)}
                  </Chip>
                ),
                memo: <span className="max-w-md line-clamp-2 text-ink-2">{e.memo ?? "—"}</span>,
                amount: <Amount paise={e.amountPaise} strong />,
                lines: (
                  <span className="num">
                    {ta("admin.money.ledger.journal.lines", { count: e.lines.length })}
                  </span>
                ),
                when: <span className="num whitespace-nowrap">{dateTime(e.occurredAt)}</span>,
              },
            }))}
            pagination={{ page, pageSize: PAGE_SIZE, total: journal.total }}
            empty={{
              icon: <BookOpenText size={40} aria-hidden />,
              title: ta("admin.money.ledger.journal.empty"),
              body: ta("admin.money.ledger.journal.emptyBody"),
            }}
          />
        ) : sellers ? (
          <DataTable
            id="money-seller-accounts"
            caption={ta("admin.money.ledger.sellers.caption")}
            path={PATH}
            params={params}
            tabs={<ViewTabs view={view} />}
            search={{ placeholder: ta("admin.money.ledger.sellers.search") }}
            columns={[
              { key: "shop", header: ta("admin.money.ledger.sellers.col.shop"), primary: true },
              {
                key: "balance",
                header: ta("admin.money.ledger.sellers.col.balance"),
                numeric: true,
              },
            ]}
            rows={sellers.items.map((s) => ({
              id: s.sellerId,
              href: `/money/payouts/sellers/${s.sellerId}`,
              label: s.shopName,
              cells: {
                shop: (
                  <Link
                    href={`/money/payouts/sellers/${s.sellerId}`}
                    className="font-medium text-ink hover:text-navy hover:underline"
                  >
                    {s.shopName}
                  </Link>
                ),
                balance: <Amount paise={s.balancePaise} strong />,
              },
            }))}
            pagination={{ page, pageSize: PAGE_SIZE, total: sellers.total }}
            empty={{
              icon: <Storefront size={40} aria-hidden />,
              title: ta("admin.money.ledger.sellers.empty"),
              body: ta("admin.money.ledger.sellers.emptyBody"),
            }}
          />
        ) : null}
      </>
    </>
  );
}

function ViewTabs({ view }: { view: "journal" | "sellers" }) {
  return (
    <FilterTabs
      label={ta("admin.money.ledger.view")}
      tabs={(["journal", "sellers"] as const).map((v) => ({
        href: withParams(PATH, {}, { view: v === "journal" ? undefined : v }),
        label: ta(`admin.money.ledger.view.${v}`),
        current: view === v,
      }))}
    />
  );
}
