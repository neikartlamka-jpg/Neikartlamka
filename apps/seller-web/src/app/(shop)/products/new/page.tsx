import type { Metadata } from "next";
import { PageHeader } from "@/components/hub";
import { ProductForm } from "@/components/product-form";
import { requirePermission, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.products.addTitle") };

export default async function NewProductPage() {
  await requirePermission("catalog");
  const categories = await (await userApi()).seller.categories({});
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={ts("seller.products.addTitle")}
        crumbs={[{ href: "/products", label: ts("seller.products.title") }]}
        description={ts("seller.products.addDescription")}
      />
      <div className="rounded-sm border border-line bg-surface p-4 md:p-6">
        <ProductForm categories={categories} />
      </div>
    </div>
  );
}
