import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ReceiptForm } from "@/components/inventory/receipt-form";
import { PageHeader } from "@/components/ui";
import { rupeesFromPaise, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.stockIn.edit") };

export default async function EditStockInPage({
  params,
}: PageProps<"/inventory/stock-in/[id]/edit">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  await requirePermission("inventory.manage");
  const api = (await userApi()).admin.inventory;
  const r = await api.receipt({ id }).catch(() => null);
  if (!r) notFound();
  if (r.status !== "draft") redirect(`/inventory/stock-in/${r.id}`);
  const [suppliers, places, current] = await Promise.all([
    api.suppliers({ archived: false, page: 1, pageSize: 100 }),
    api.locations({}),
    api.variantOptions({ q: "", ids: r.items.map((i) => i.variantId) }),
  ]);
  const cost = new Map(current.map((v) => [v.variantId, v.costPaise]));
  const list = suppliers.items.map((s) => ({ id: s.id, name: s.name }));
  if (r.supplierId && r.supplierName && !list.some((s) => s.id === r.supplierId))
    list.push({ id: r.supplierId, name: r.supplierName });

  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title={ta("admin.inventory.stockIn.editTitle", { no: r.receiptNo })}
        description={ta("admin.inventory.stockIn.draftNote")}
        crumbs={[
          { label: ta("admin.inventory.stockIn.title"), href: "/inventory/stock-in" },
          { label: r.receiptNo, href: `/inventory/stock-in/${r.id}` },
        ]}
      />
      <ReceiptForm
        suppliers={list}
        places={places}
        initial={{
          id: r.id,
          receiptNo: r.receiptNo,
          supplierId: r.supplierId,
          locationId: r.locationId,
          billNo: r.billNo ?? "",
          billDate: (r.billDate ?? r.createdAt).slice(0, 10),
          note: r.note ?? "",
          lines: r.items.map((i) => ({
            variantId: i.variantId,
            title: i.title,
            variantLabel: i.variantLabel,
            sku: i.sku,
            imageKey: i.imageKey,
            currentCostPaise: cost.get(i.variantId) ?? null,
            qty: String(i.qty),
            cost: rupeesFromPaise(i.unitCostPaise),
          })),
        }}
      />
    </div>
  );
}
