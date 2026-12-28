import { useQuery } from "@tanstack/react-query";
import { Redirect } from "expo-router";
import { ErrorState, Loading } from "@toumun/ui-native";
import { useAuth } from "../src/lib/auth-context";
import { useStaffMe } from "../src/lib/queries";
import { ts } from "@toumun/i18n/seller";

/**
 * Routes the signed-in person to the right place: sign-in, shop onboarding, the seller tabs, or rider jobs.
 * A brand-new account (phone, email or Google) is a customer with no shop yet, so it goes to onboarding,
 * the same as on the seller website.
 */
export default function Gate() {
  const { me, loading, api } = useAuth();
  const isSeller = me?.roles.includes("seller") ?? false;
  const isRider = me?.roles.includes("rider") ?? false;

  const onboarding = useQuery({
    queryKey: ["onboarding", "state"],
    queryFn: () => api.onboarding.state({}),
    enabled: !loading && Boolean(me),
  });
  // Staff invited to someone else's shop: this call links them on their first sign-in.
  const staff = useStaffMe(!loading && Boolean(me) && onboarding.data?.status === "none" && !isSeller);

  if (loading) return <Loading label={ts("seller.common.loadingYourAccount")} />;
  if (!me) return <Redirect href="/(auth)/sign-in" />;
  if (onboarding.isPending) return <Loading label={ts("seller.auth.checkingShop")} />;
  if (onboarding.isError) return <ErrorState message={ts("seller.auth.couldntLoadShop")} onRetry={() => void onboarding.refetch()} />;

  // The platform's own store is run from the admin panel (phase2plan.md 4.18), never from this app.
  if (onboarding.data.platformStore) return <Redirect href="/not-seller?reason=platform" />;
  const status = onboarding.data.status;
  if (status === "active") return <Redirect href="/(tabs)" />;
  if (status === "none") {
    // Staff added to someone else's shop have no application of their own.
    if (isSeller) return <Redirect href="/(tabs)" />;
    if (staff.isPending) return <Loading label={ts("seller.auth.checkingShop")} />;
    if (staff.data) return <Redirect href="/(tabs)" />;
    if (isRider) return <Redirect href="/(rider)/jobs" />;
  }
  return <Redirect href="/(onboarding)" />;
}
