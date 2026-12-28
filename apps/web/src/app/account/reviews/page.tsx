import type { Metadata } from "next";
import { AccountShell } from "@/components/account/account-shell";
import { ReviewList } from "@/components/account/review-list";
import { requireMe, userApi } from "@/lib/session";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.reviews"), robots: { index: false } };
}

export default async function ReviewsPage() {
  await requireMe("/account/reviews");
  const t = await getT();
  const reviews = await (await userApi()).account.reviews({});
  return (
    <AccountShell
      active="reviews"
      title={t("account.reviews")}
      intro={t("web.account.reviews.intro")}
    >
      <ReviewList initial={reviews} />
    </AccountShell>
  );
}
