import type { Metadata } from "next";
import { ArrowSquareOut } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DeliveryCharge } from "@/components/delivery-charge";
import { PageHeader } from "@/components/hub";
import { StoreForm } from "@/components/store-form";
import { requirePermission, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.nav.shopPage") };

export default async function StorePage() {
  await requirePermission("settings");
  const api = await userApi();
  const [store, home, settings] = await Promise.all([
    api.store.get({}),
    api.seller.home({}),
    api.onboarding.settings({}),
  ]);
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={ts("seller.nav.shopPage")}
        description={ts("seller.store.pageDescription", { name: store.name })}
        actions={
          <a
            href={`${site}/s/${home.store.slug}`}
            target="_blank"
            rel="noreferrer"
            className={buttonClass({ variant: "secondary", size: "sm" })}
          >
            <ArrowSquareOut size={16} aria-hidden /> {ts("seller.shell.seeMyShopPage")}
            <span className="sr-only"> {ts("seller.common.opensInNewTab")}</span>
          </a>
        }
      />
      <StoreForm store={store} />
      <DeliveryCharge charge={settings} />
    </div>
  );
}
