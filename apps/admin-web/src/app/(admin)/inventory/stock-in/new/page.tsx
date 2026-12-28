import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { HelpLink } from "@/components/help-link";
import { ReceiptForm } from "@/components/inventory/receipt-form";
import { PageHeader } from "@/components/ui";
import { lineFromOption, uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.stockIn.newTitle") };

/** Record a delivery. `?variant=<id>` starts with that item on the list; `?supplier=<id>` picks the supplier. */
export default async function NewStockInPage({
  searchParams,
}: PageProps<"/inventory/stock-in/new">) {
  await requirePermission("inventory.manage");
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const variant = uuidOr(one(sp.variant));
  const supplier = uuidOr(one(sp.supplier));
  const api = (await userApi()).admin.inventory;
  const [suppliers, places, pre] = await Promise.all([
    api.suppliers({ archived: false, page: 1, pageSize: 100 }),
    api.locations({}),
    variant ? api.variantOptions({ q: "", ids: [variant] }).catch(() => []) : Promise.resolve([]),
  ]);

  return (
    <div className="max-w-5xl mx-auto">
      <PageHeader
        title={ta("admin.inventory.stockIn.newTitle")}
        description={ta("admin.inventory.stockIn.newDesc")}
        crumbs={[
          { label: ta("admin.route.inventory.title"), href: "/inventory" },
          { label: ta("admin.inventory.stockIn.title"), href: "/inventory/stock-in" },
        ]}
        meta={<HelpLink article="stock-in" topic={ta("admin.inventory.stockIn.title")} />}
      />
      <ReceiptForm
        suppliers={suppliers.items.map((s) => ({ id: s.id, name: s.name }))}
        places={places}
        initialLines={pre.map((v) => lineFromOption(v))}
        initialSupplierId={
          suppliers.items.some((s) => s.id === supplier) ? (supplier ?? null) : null
        }
      />
    </div>
  );
}
