import type { Metadata } from "next";
import { AccountShell } from "@/components/account/account-shell";
import { WishlistGrid } from "@/components/discovery/wishlist-grid";
import { getPlace, pointOf } from "@/lib/location";
import { requireMe, userApi } from "@/lib/session";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.wishlist"), robots: { index: false } };
}

export default async function WishlistPage() {
  await requireMe("/account/wishlist");
  const t = await getT();
  const point = pointOf(await getPlace());
  const items = await (await userApi()).engagement.wishlist({ point });
  return (
    <AccountShell
      active="wishlist"
      title={t("account.wishlist")}
      intro={t("web.account.wishlist.intro")}
    >
      <WishlistGrid initial={items} />
    </AccountShell>
  );
}
