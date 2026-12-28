import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import { Package } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";
import { HelpLink } from "@/components/help-link";
import { InventoryNav } from "@/components/inventory/inventory-nav";
import {
  LocationFormButton,
  MakePackingButton,
  TogglePlaceButton,
} from "@/components/inventory/location-actions";
import { Chip, PageHeader } from "@/components/ui";
import { moneyShort } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.locations.title") };

export default async function PlacesPage() {
  await requirePermission("inventory.manage");
  const places = await (await userApi()).admin.inventory.locations({});
  const sorted = [...places].sort(
    (a, b) =>
      Number(b.isDefault) - Number(a.isDefault) ||
      Number(b.isActive) - Number(a.isActive) ||
      a.name.localeCompare(b.name),
  );

  return (
    <>
      <PageHeader
        title={ta("admin.inventory.locations.title")}
        description={ta("admin.inventory.locations.desc")}
        crumbs={[{ label: ta("admin.route.inventory.title"), href: "/inventory" }]}
        meta={<HelpLink article="stock-places" topic={ta("admin.inventory.locations.title")} />}
        actions={<LocationFormButton />}
      />
      <InventoryNav current="locations" />
      <ul
        aria-label={ta("admin.inventory.locations.list")}
        className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3"
      >
        {sorted.map((p) => (
          <li
            key={p.id}
            className={cn(
              "flex min-w-0 flex-col rounded-md border bg-surface p-4",
              p.isDefault ? "border-navy" : "border-line",
              !p.isActive && "bg-sunken",
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-h3 font-semibold break-words text-ink">{p.name}</h2>
                <p className="num text-caption text-ink-3">{p.code}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {p.isDefault ? (
                  <Chip tone="info">
                    <Package size={14} aria-hidden />
                    {ta("admin.inventory.common.packing")}
                  </Chip>
                ) : null}
                {!p.isActive ? (
                  <Chip tone="neutral">{ta("admin.inventory.common.off")}</Chip>
                ) : null}
              </div>
            </div>
            <p className="mt-2 text-body-sm break-words text-ink-2">
              {p.address || (
                <span className="text-ink-3">{ta("admin.inventory.locations.noAddress")}</span>
              )}
            </p>
            {p.isDefault ? (
              <p className="mt-1 text-caption text-ink-3">
                {ta("admin.inventory.locations.packingHint")}
              </p>
            ) : null}
            <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-3">
              <div>
                <dt className="text-caption text-ink-3">{ta("admin.inventory.locations.skus")}</dt>
                <dd className="num text-body font-semibold">{p.skus.toLocaleString("en-IN")}</dd>
              </div>
              <div>
                <dt className="text-caption text-ink-3">{ta("admin.inventory.locations.units")}</dt>
                <dd className="num text-body font-semibold">{p.units.toLocaleString("en-IN")}</dd>
              </div>
              <div>
                <dt className="text-caption text-ink-3">{ta("admin.inventory.locations.value")}</dt>
                <dd className="num text-body font-semibold">{moneyShort(p.valueAtCostPaise)}</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <LocationFormButton place={p} size="sm" />
              {p.isActive && !p.isDefault ? <MakePackingButton place={p} /> : null}
              {!p.isDefault ? <TogglePlaceButton place={p} /> : null}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
