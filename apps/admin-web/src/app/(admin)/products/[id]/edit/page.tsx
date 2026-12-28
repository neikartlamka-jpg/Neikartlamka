import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Info } from "@phosphor-icons/react/ssr";
import { ProductEditor } from "@/components/product-form";
import { PageHeader } from "@/components/ui";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.prod.form.editTitle") };

export default async function EditProductPage({ params }: PageProps<"/products/[id]/edit">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const api = (await userApi()).admin.catalog;
  const [product, categories] = await Promise.all([
    api.productForm({ id }).catch(() => null),
    api.categories({}),
  ]);
  if (!product) notFound();

  return (
    <div className="max-w-3xl mx-auto w-full min-w-0">
      <PageHeader
        crumbs={[
          { href: "/products", label: ta("admin.prod.list.crumb") },
          { href: `/products/${product.id}`, label: product.title },
        ]}
        title={ta("admin.prod.form.editTitle")}
        description={ta("admin.prod.form.editDesc", { shop: product.storeName })}
      />
      {product.hasPendingChanges ? (
        <p className="mb-5 flex items-start gap-2 rounded-md border border-warning/25 bg-warning-subtle px-4 py-3 text-body-sm text-warning">
          <Info size={18} aria-hidden className="mt-px shrink-0" />
          {ta("admin.prod.form.pendingWarning")}
        </p>
      ) : null}
      <ProductEditor categories={categories} initial={product} />
    </div>
  );
}
