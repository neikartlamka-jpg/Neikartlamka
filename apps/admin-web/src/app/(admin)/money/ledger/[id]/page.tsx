import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { accountName, uuidOr } from "@/components/money/books";
import { Amount, journalKindLabel } from "@/components/money/shared";
import { Chip, Facts, Table, rowClass } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.money.ledger.entry.title") };

export default async function JournalEntryPage({ params }: PageProps<"/money/ledger/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  await requirePermission("money.view");
  const e = await (await userApi()).admin.money.journalEntry({ id }).catch(() => null);
  if (!e) notFound();
  const debits = e.lines.reduce((t, l) => t + l.debitPaise, 0);
  const credits = e.lines.reduce((t, l) => t + l.creditPaise, 0);
  const balanced = debits === credits;

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.route.money.title"), href: "/money" },
        { label: ta("admin.money.ledger.title"), href: "/money/ledger" },
      ]}
      title={<span className="num">{e.refLabel}</span>}
      meta={
        <>
          <Chip tone="navy">{journalKindLabel(e.kind)}</Chip>
          <Chip tone={balanced ? "success" : "danger"}>
            {balanced
              ? ta("admin.money.ledger.entry.balanced")
              : ta("admin.money.ledger.entry.unbalanced")}
          </Chip>
        </>
      }
      description={ta("admin.money.ledger.entry.desc")}
      aside={
        <DetailSection title={ta("admin.money.ledger.entry.title")}>
          <Facts
            cols={1}
            items={[
              { label: ta("admin.money.ledger.entry.kind"), value: journalKindLabel(e.kind) },
              {
                label: ta("admin.money.ledger.entry.amount"),
                value: <span className="num font-semibold">{money(e.amountPaise)}</span>,
              },
              {
                label: ta("admin.money.ledger.entry.when"),
                value: <span className="num">{dateTime(e.occurredAt)}</span>,
              },
              {
                label: ta("admin.money.ledger.entry.ref"),
                value: e.refHref ? (
                  <Link href={e.refHref} className="num text-navy hover:underline">
                    {e.refLabel}
                  </Link>
                ) : (
                  <span className="num">{e.refLabel}</span>
                ),
              },
              { label: ta("admin.money.ledger.entry.memo"), value: e.memo ?? "—" },
              {
                label: ta("admin.money.ledger.entry.key"),
                value: (
                  <code className="font-mono text-caption break-all text-ink-2">
                    {e.idempotencyKey}
                  </code>
                ),
                hint: ta("admin.money.ledger.entry.keyHint"),
              },
            ]}
          />
        </DetailSection>
      }
    >
      <DetailSection
        title={ta("admin.money.ledger.entry.lines")}
        flush
        className="[&_[data-density]]:rounded-none [&_[data-density]]:border-0"
      >
        <Table
          fit
          caption={ta("admin.money.ledger.entry.linesCaption")}
          head={
            <>
              <th scope="col">{ta("admin.money.ledger.entry.col.account")}</th>
              <th scope="col" className="text-right">
                {ta("admin.money.ledger.entry.col.debit")}
              </th>
              <th scope="col" className="text-right">
                {ta("admin.money.ledger.entry.col.credit")}
              </th>
            </>
          }
        >
          {e.lines.map((l, i) => (
            <tr key={`${l.account}-${i}`} className={rowClass}>
              <td className="min-w-0">
                <span className="block font-medium text-ink">{accountName(l.account)}</span>
                {l.shopName ? (
                  l.sellerId ? (
                    <Link
                      href={`/money/payouts/sellers/${l.sellerId}`}
                      className="block truncate text-caption text-navy hover:underline"
                    >
                      {l.shopName}
                    </Link>
                  ) : (
                    <span className="block truncate text-caption text-ink-3">{l.shopName}</span>
                  )
                ) : null}
              </td>
              <td className="text-right">
                {l.debitPaise ? (
                  <Amount paise={l.debitPaise} />
                ) : (
                  <span className="text-ink-3">—</span>
                )}
              </td>
              <td className="text-right">
                {l.creditPaise ? (
                  <Amount paise={l.creditPaise} />
                ) : (
                  <span className="text-ink-3">—</span>
                )}
              </td>
            </tr>
          ))}
          <tr className={`${rowClass} [&>td]:bg-head font-semibold`}>
            <th scope="row" className="py-2.5 pl-4 text-left text-body-sm">
              {ta("admin.money.ledger.entry.totals")}
            </th>
            <td className="text-right">
              <Amount paise={debits} strong />
            </td>
            <td className="text-right">
              <Amount paise={credits} strong />
            </td>
          </tr>
        </Table>
      </DetailSection>

      {e.related.length ? (
        <DetailSection title={ta("admin.money.ledger.entry.related")}>
          <p className="mb-3 text-body-sm text-ink-2">
            {ta("admin.money.ledger.entry.relatedHint")}
          </p>
          <ul className="flex flex-col divide-y divide-line/70">
            {e.related.map((x) => (
              <li key={x.id}>
                <Link
                  href={`/money/ledger/${x.id}`}
                  className="flex min-h-11 items-center justify-between gap-3 py-2 hover:text-navy"
                >
                  <span className="min-w-0">
                    <span className="block font-medium">{journalKindLabel(x.kind)}</span>
                    {x.memo ? (
                      <span className="block truncate text-caption text-ink-3">{x.memo}</span>
                    ) : null}
                  </span>
                  <span className="num shrink-0 text-caption text-ink-3">
                    {dateTime(x.occurredAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </DetailSection>
      ) : null}
    </DetailLayout>
  );
}
