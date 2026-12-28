import type { ReactNode } from "react";
import { Redirect, Stack } from "expo-router";
import type { SellerPermission } from "@toumun/contracts";
import { ErrorState, Loading, color, fontFamily } from "@toumun/ui-native";
import { useAuth } from "../lib/auth-context";
import { errorStatus } from "../lib/network";
import { useStaffMe } from "../lib/queries";
import { ts } from "@toumun/i18n/seller";

/** Header used by the pushed screens (same look as Staff and Shop settings). */
export function ScreenHeader({ title }: { title: string }) {
  return (
    <Stack.Screen
      options={{
        headerShown: true,
        title,
        headerShadowVisible: false,
        headerStyle: { backgroundColor: color.canvas },
        headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
        headerTintColor: color.navy,
      }}
    />
  );
}

/** What the signed-in shop member may open (packages/contracts/src/staff.ts). */
export function useCan() {
  const staff = useStaffMe();
  return (p: SellerPermission) => staff.data?.permissions.includes(p) ?? false;
}

/**
 * Shows `children` only to members whose role includes `permission`; anyone else goes back to Today.
 * The API refuses the calls anyway; this keeps people from landing on a screen that can only fail.
 */
export function Gate({
  permission,
  title,
  children,
}: {
  permission: SellerPermission;
  title: string;
  children: ReactNode;
}) {
  const { me, loading } = useAuth();
  const staff = useStaffMe(!loading && Boolean(me));
  if (loading || staff.isPending)
    return (
      <>
        <ScreenHeader title={title} />
        <Loading label={ts("seller.common.loading")} />
      </>
    );
  if (!me) return <Redirect href="/(auth)/sign-in" />;
  if (staff.isError && errorStatus(staff.error) !== 403)
    return (
      <>
        <ScreenHeader title={title} />
        <ErrorState
          message={ts("seller.auth.couldntLoadShop")}
          onRetry={() => void staff.refetch()}
        />
      </>
    );
  if (!staff.data?.permissions.includes(permission)) return <Redirect href="/(tabs)" />;
  return (
    <>
      <ScreenHeader title={title} />
      {children}
    </>
  );
}

/** A message from an API refusal, or a calm fallback. */
export const errorText = (e: unknown, fallback = ts("seller.common.thatDidntWork")) =>
  e instanceof Error && e.message ? e.message : fallback;
