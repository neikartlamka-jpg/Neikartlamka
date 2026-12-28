import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { ProductEditor, type StoreOption } from "@/components/product-form";
import { PageHeader } from "@/components/ui";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.prod.form.newTitle") };

const UUID = /^[0-9a-f-]{36}$/;

export default async function NewProductPage({ searchParams }: PageProps<"/products/new">) {
  const sp = await searchParams;
  const storeId = typeof sp.store === "string" && UUID.test(sp.store) ? sp.store : undefined;
  const api = (await userApi()).admin.catalog;
  const [categories, stores] = await Promise.all([
    api.categories({}),
    storeId ? api.stores({}).catch((): StoreOption[] => []) : Promise.resolve([] as StoreOption[]),
  ]);
  const store = storeId ? (stores.find((s) => s.id === storeId) ?? null) : null;

  return (
    <div className="max-w-3xl mx-auto w-full min-w-0">
      <PageHeader
        crumbs={[{ href: "/products", label: ta("admin.prod.list.crumb") }]}
        title={ta("admin.prod.form.newTitle")}
        description={ta("admin.prod.form.newDesc")}
      />
      <ProductEditor categories={categories} store={store} />
    </div>
  );
}
