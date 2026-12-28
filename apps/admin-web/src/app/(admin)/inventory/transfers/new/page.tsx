import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { TransferForm } from "@/components/inventory/transfer-form";
import { Empty, PageHeader, Panel } from "@/components/ui";
import { uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.transfers.newTitle") };

/** `?variant=<id>` starts with that item on the list. */
export default async function NewTransferPage({
  searchParams,
}: PageProps<"/inventory/transfers/new">) {
  await requirePermission("inventory.manage");
  const sp = await searchParams;
  const variant = uuidOr(Array.isArray(sp.variant) ? sp.variant[0] : sp.variant);
  const api = (await userApi()).admin.inventory;
  const [places, pre] = await Promise.all([
    api.locations({}),
    variant ? api.variantOptions({ q: "", ids: [variant] }).catch(() => []) : Promise.resolve([]),
  ]);
  const enough = places.filter((p) => p.isActive).length > 1;

  return (
    <div className="max-w-4xl mx-auto">
      <PageHeader
        title={ta("admin.inventory.transfers.newTitle")}
        description={ta("admin.inventory.transfers.newDesc")}
        crumbs={[
          { label: ta("admin.route.inventory.title"), href: "/inventory" },
          { label: ta("admin.inventory.transfers.title"), href: "/inventory/transfers" },
        ]}
        meta={<HelpLink article="stock-transfers" topic={ta("admin.inventory.transfers.title")} />}
      />
      {enough ? (
        <TransferForm places={places} preset={pre} />
      ) : (
        <Panel>
          <Empty
            title={ta("admin.inventory.transfers.empty")}
            body={ta("admin.inventory.transfers.needPlaces")}
            action={
              <Link href="/inventory/locations" className={buttonClass({ variant: "primary" })}>
                {ta("admin.inventory.locations.new")}
              </Link>
            }
          />
        </Panel>
      )}
    </div>
  );
}
