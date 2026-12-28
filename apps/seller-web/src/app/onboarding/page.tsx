import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Clock, Prohibit, Storefront } from "@phosphor-icons/react/ssr";
import { SELLER_STATUS_LABEL } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { Badge, SelvedgeStripe } from "@toumun/ui-web";
import { DevApprove, OnboardingWizard } from "@/components/onboarding-wizard";
import { SignOutButton } from "@/components/sign-out";
import { Wordmark } from "@/components/wordmark";
import { getMe, getOnboarding, userApi } from "@/lib/session";
import { PasskeyOfferCard } from "@/components/passkey";

export const metadata: Metadata = { title: ts("seller.onboarding.metaTitle") };

export default async function OnboardingPage() {
  const me = await getMe();
  if (!me) redirect("/signin?next=/onboarding");
  const state = await getOnboarding();
  if (!state) redirect("/signin?next=/onboarding");
  if (state.status === "active" && !state.platformStore) redirect("/");
  const editable =
    state.status === "none" || state.status === "draft" || state.status === "needs_changes";
  const localities = editable
    ? (await (await userApi()).location.localities({})).filter((l) => l.serviceable)
    : [];
  return (
    <div className="flex min-h-dvh flex-col">
      <SelvedgeStripe />
      <PasskeyOfferCard />
      <header className="container-page flex h-16 items-center justify-between gap-3">
        <Wordmark />
        <SignOutButton />
      </header>
      <main id="main" className="container-page flex-1 py-6 md:py-10">
        <div className="max-w-2xl mx-auto">
          {state.platformStore ? (
            <div className="rounded-md border border-line bg-surface p-6 md:p-8">
              <Storefront size={32} aria-hidden className="text-navy" />
              <h1 className="mt-4 text-h1 font-semibold text-ink">
                {ts("seller.platformStore.title")}
              </h1>
              <p className="mt-2 text-body text-ink-2">{ts("seller.platformStore.body")}</p>
              <p className="mt-4 text-body-sm text-ink-2">{ts("seller.platformStore.next")}</p>
            </div>
          ) : null}
          {state.platformStore ? null : state.status !== "none" ? (
            <p className="mb-4 flex items-center gap-2 text-body-sm text-ink-2">
              {ts("seller.onboarding.applicationStatus")}
              <Badge
                tone={
                  state.status === "kyc_pending"
                    ? "info"
                    : state.status === "needs_changes"
                      ? "warning"
                      : state.status === "rejected" || state.status === "suspended"
                        ? "danger"
                        : "neutral"
                }
              >
                {SELLER_STATUS_LABEL[state.status]}
              </Badge>
            </p>
          ) : null}
          {state.platformStore ? null : editable ? (
            <>
              {state.status === "needs_changes" ? (
                <div className="mb-6 rounded-md bg-warning-subtle p-4 text-body-sm text-warning">
                  <p className="font-semibold">
                    {ts("seller.onboarding.needsCorrections")}
                  </p>
                  {state.reviewNote ? <p className="mt-1">{state.reviewNote}</p> : null}
                </div>
              ) : state.status === "none" ? (
                <div className="mb-6">
                  <h1 className="text-display font-semibold text-ink">
                    {ts("seller.onboarding.openOnNeikart")}
                  </h1>
                  <p className="mt-2 text-body text-ink-2">
                    {ts("seller.onboarding.intro")}
                  </p>
                </div>
              ) : null}
              <div className="rounded-md border border-line bg-surface p-5 md:p-8">
                <OnboardingWizard
                  initial={state}
                  localities={localities.map((l) => ({
                    id: l.id,
                    name: l.name,
                    pincode: l.pincode,
                  }))}
                  defaults={{ name: me.name, phone: me.phone, email: me.email }}
                />
              </div>
            </>
          ) : state.status === "kyc_pending" ? (
            <div className="rounded-md border border-line bg-surface p-6 md:p-8">
              <Clock size={32} aria-hidden className="text-navy" />
              <h1 className="mt-4 text-h1 font-semibold text-ink">
                {ts("seller.onboarding.underReview")}
              </h1>
              <p className="mt-2 text-body text-ink-2">
                {ts("seller.onboarding.underReviewBody", {
                  shop: state.shop?.name ?? ts("seller.onboarding.yourShopFallback"),
                })}
              </p>
              <p className="mt-4 text-body-sm text-ink-2">
                {ts("seller.onboarding.nothingToDo")}
              </p>
              {process.env.NODE_ENV !== "production" ? <DevApprove /> : null}
            </div>
          ) : (
            <div className="rounded-md border border-line bg-surface p-6 md:p-8">
              <Prohibit size={32} aria-hidden className="text-danger" />
              <h1 className="mt-4 text-h1 font-semibold text-ink">
                {state.status === "suspended"
                  ? ts("seller.onboarding.suspended")
                  : ts("seller.onboarding.notApproved")}
              </h1>
              {state.reviewNote ? (
                <p className="mt-2 text-body text-ink-2">{state.reviewNote}</p>
              ) : null}
              <p className="mt-4 text-body-sm text-ink-2">
                {ts("seller.onboarding.contactSupport")}
              </p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
