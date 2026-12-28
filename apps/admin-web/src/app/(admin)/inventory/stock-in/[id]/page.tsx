import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PencilSimple } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { LineList } from "@/components/inventory/line-list";
import { CancelReceiptButton, PostReceiptButton } from "@/components/inventory/record-actions";
import { Chip, Facts } from "@/components/ui";
import { date, dateTime, money } from "@/lib/format";
import { RECEIPT_TONE, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.stockIn.title") };

export default async function StockInPage({ params }: PageProps<"/inventory/stock-in/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  await requirePermission("inventory.manage");
  const r = await (await userApi()).admin.inventory.receipt({ id }).catch(() => null);
  if (!r) notFound();
  const draft = r.status === "draft";
  const statusLabel = ta(`admin.inventory.stockIn.status.${r.status}`);

  return (
    <DetailLayout
      crumbs={[
        { label: ta("admin.route.inventory.title"), href: "/inventory" },
        { label: ta("admin.inventory.stockIn.title"), href: "/inventory/stock-in" },
      ]}
      title={<span className="num">{r.receiptNo}</span>}
      meta={<Chip tone={RECEIPT_TONE[r.status]}>{statusLabel}</Chip>}
      description={ta("admin.inventory.stockIn.detailDesc", {
        status: r.supplierName ?? ta("admin.inventory.common.noSupplier"),
        place: r.locationName,
      })}
      help={<HelpLink article="stock-in" topic={ta("admin.inventory.stockIn.title")} />}
      primaryAction={
        draft ? <PostReceiptButton id={r.id} units={r.units} place={r.locationName} /> : undefined
      }
      actions={
        draft ? (
          <>
            <Link
              href={`/inventory/stock-in/${r.id}/edit`}
              className={buttonClass({ variant: "secondary" })}
            >
              <PencilSimple size={16} aria-hidden />
              {ta("admin.inventory.stockIn.edit")}
            </Link>
            <CancelReceiptButton id={r.id} />
          </>
        ) : undefined
      }
      summary={
        <FieldHint className="rounded-md border border-line bg-surface p-4">
          {draft
            ? ta("admin.inventory.stockIn.draftNote")
            : r.status === "posted"
              ? ta("admin.inventory.stockIn.postedNote")
              : ta("admin.inventory.stockIn.cancelledNote")}
        </FieldHint>
      }
      aside={
        <DetailSection title={ta("admin.inventory.stockIn.details")} id="details">
          <Facts
            cols={1}
            items={[
              {
                label: ta("admin.inventory.stockIn.facts.supplier"),
                value: r.supplierId ? (
                  <Link
                    href={`/inventory/suppliers/${r.supplierId}`}
                    className="font-medium text-navy hover:underline"
                  >
                    {r.supplierName}
                  </Link>
                ) : (
                  ta("admin.inventory.common.noSupplier")
                ),
              },
              {
                label: ta("admin.inventory.stockIn.facts.bill"),
                value: r.billNo
                  ? r.billDate
                    ? ta("admin.inventory.stockIn.billDated", {
                        bill: r.billNo,
                        date: date(r.billDate),
                      })
                    : r.billNo
                  : ta("admin.inventory.stockIn.noBill"),
              },
              { label: ta("admin.inventory.stockIn.facts.place"), value: r.locationName },
              {
                label: ta("admin.inventory.stockIn.facts.createdBy"),
                value: r.createdBy ?? ta("admin.inventory.common.system"),
                hint: dateTime(r.createdAt),
              },
              ...(r.postedAt
                ? [
                    {
                      label: ta("admin.inventory.stockIn.facts.postedBy"),
                      value: r.postedBy ?? ta("admin.inventory.common.system"),
                      hint: dateTime(r.postedAt),
                    },
                  ]
                : []),
              ...(r.note
                ? [{ label: ta("admin.inventory.stockIn.facts.note"), value: r.note }]
                : []),
            ]}
          />
        </DetailSection>
      }
    >
      <DetailSection
        title={ta("admin.inventory.stockIn.itemsTitle")}
        id="items"
        flush
        action={
          <span className="text-body-sm text-ink-2">
            {ta("admin.inventory.common.itemsCount", { count: r.itemCount })}
          </span>
        }
      >
        <LineList
          caption={ta("admin.inventory.stockIn.itemsTitle")}
          heads={[
            ta("admin.inventory.common.qty"),
            ta("admin.inventory.common.unitCost"),
            ta("admin.inventory.common.lineTotal"),
          ]}
          lines={r.items.map((i) => ({
            key: i.variantId,
            imageKey: i.imageKey,
            title: i.title,
            sub: `${i.variantLabel} · ${i.sku}`,
            figures: [
              { label: ta("admin.inventory.common.qty"), value: i.qty.toLocaleString("en-IN") },
              { label: ta("admin.inventory.common.unitCost"), value: money(i.unitCostPaise) },
              {
                label: ta("admin.inventory.common.lineTotal"),
                value: money(i.lineCostPaise),
                strong: true,
              },
            ],
          }))}
        />
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line px-4 py-3">
          <span className="text-body-sm text-ink-2">
            {ta("admin.inventory.stockIn.totalUnits", { count: r.units })}
          </span>
          <span className="text-body-lg font-semibold">
            {ta("admin.inventory.common.total")}{" "}
            <span className="num">{money(r.totalCostPaise)}</span>
          </span>
        </div>
      </DetailSection>
    </DetailLayout>
  );
}
