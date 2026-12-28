import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { ArchiveSupplierButton, EditSupplierButton } from "@/components/inventory/supplier-actions";
import { KpiRow, KpiTile } from "@/components/kpi";
import { Chip, Facts } from "@/components/ui";
import { date, dateShort, money, phone } from "@/lib/format";
import { RECEIPT_TONE, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.suppliers.title") };

export default async function SupplierPage({ params }: PageProps<"/inventory/suppliers/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  await requirePermission("inventory.manage");
  const s = await (await userApi()).admin.inventory.supplier({ id }).catch(() => null);
  if (!s) notFound();
  const dash = <span className="text-ink-3">—</span>;

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.route.inventory.title"), href: "/inventory" },
        { label: ta("admin.inventory.suppliers.title"), href: "/inventory/suppliers" },
      ]}
      title={s.name}
      meta={
        s.archived ? (
          <Chip tone="neutral">{ta("admin.inventory.suppliers.archivedChip")}</Chip>
        ) : undefined
      }
      description={ta("admin.inventory.suppliers.detailDesc", { date: date(s.createdAt) })}
      help={<HelpLink article="suppliers" topic={ta("admin.inventory.suppliers.title")} />}
      primaryAction={
        s.archived ? undefined : (
          <Link
            href={`/inventory/stock-in/new?supplier=${s.id}`}
            className={buttonClass({ variant: "primary" })}
          >
            <ArrowDown size={18} aria-hidden />
            {ta("admin.inventory.suppliers.receiveFrom")}
          </Link>
        )
      }
      actions={
        <>
          <EditSupplierButton supplier={s} />
          <ArchiveSupplierButton id={s.id} name={s.name} archived={s.archived} />
        </>
      }
      summary={
        <div className="flex flex-col gap-4">
          <KpiRow>
            <KpiTile label={ta("admin.inventory.suppliers.kpi.receipts")} value={s.receipts} />
            <KpiTile
              label={ta("admin.inventory.suppliers.kpi.bought")}
              value={money(s.totalBoughtPaise)}
            />
            <KpiTile
              label={ta("admin.inventory.suppliers.kpi.last")}
              value={
                s.lastReceivedAt
                  ? dateShort(s.lastReceivedAt)
                  : ta("admin.inventory.suppliers.never")
              }
            />
          </KpiRow>
          {s.archived ? (
            <FieldHint className="rounded-md border border-line bg-surface p-4">
              {ta("admin.inventory.suppliers.archivedNote")}
            </FieldHint>
          ) : null}
        </div>
      }
      aside={
        <DetailSection title={ta("admin.inventory.suppliers.contact")} id="contact">
          <Facts
            cols={1}
            items={[
              {
                label: ta("admin.inventory.suppliers.phone"),
                value: s.phone ? (
                  <a href={`tel:${s.phone}`} className="num text-navy hover:underline">
                    {phone(s.phone)}
                  </a>
                ) : (
                  dash
                ),
              },
              {
                label: ta("admin.inventory.suppliers.email"),
                value: s.email ? (
                  <a href={`mailto:${s.email}`} className="break-all text-navy hover:underline">
                    {s.email}
                  </a>
                ) : (
                  dash
                ),
              },
              { label: ta("admin.inventory.suppliers.address"), value: s.address ?? dash },
              {
                label: ta("admin.inventory.suppliers.gstin"),
                value: s.gstin ? <span className="num">{s.gstin}</span> : dash,
              },
              { label: ta("admin.inventory.suppliers.supplies"), value: s.supplies ?? dash },
              ...(s.notes
                ? [
                    {
                      label: ta("admin.inventory.suppliers.notes"),
                      value: <span className="whitespace-pre-line">{s.notes}</span>,
                    },
                  ]
                : []),
            ]}
          />
        </DetailSection>
      }
    >
      <DetailSection title={ta("admin.inventory.suppliers.recent")} id="recent" flush>
        {s.recent.length ? (
          <ul className="divide-y divide-line">
            {s.recent.map((r) => (
              <li key={r.id}>
                <Link
                  href={`/inventory/stock-in/${r.id}`}
                  className="hover:bg-row-hover flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3"
                >
                  <span className="num font-semibold text-navy">{r.receiptNo}</span>
                  <Chip tone={RECEIPT_TONE[r.status]}>
                    {ta(`admin.inventory.stockIn.status.${r.status}`)}
                  </Chip>
                  <span className="text-body-sm text-ink-2">
                    {r.billNo ?? ta("admin.inventory.stockIn.noBill")} ·{" "}
                    {dateShort(r.postedAt ?? r.createdAt)}
                  </span>
                  <span className="num ml-auto text-body-sm">
                    {ta("admin.inventory.common.units", { count: r.units })} ·{" "}
                    <span className="font-semibold">{money(r.totalCostPaise)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 py-8 text-center text-body-sm text-ink-3">
            {ta("admin.inventory.suppliers.noRecent")}
          </p>
        )}
      </DetailSection>
    </DetailLayout>
  );
}
