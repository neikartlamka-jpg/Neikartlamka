import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { visitorHeaders } from "./visitor";
import { createApiClient, ORPCError } from "@toumun/api-client";
import type { SellerPermission } from "@toumun/contracts";

const baseUrl = process.env.API_URL ?? "http://localhost:4000";

/** API client acting as the visitor: forwards their cookies to the API. One per request. */
export const userApi = cache(async () => {
  const cookie = (await headers()).get("cookie") ?? "";
  return createApiClient({
    baseUrl,
    credentials: "omit",
    headers: async (): Promise<Record<string, string>> => ({
      ...(await visitorHeaders()),
      ...(cookie ? { cookie } : {}),
    }),
  });
});

const hasSessionCookie = async () =>
  (await cookies()).getAll().some((c) => c.name.endsWith("tb.session_token"));

/** The signed-in person, or null. Skips the network when there is no session cookie. */
export const getMe = cache(async () => {
  if (!(await hasSessionCookie())) return null;
  const api = await userApi();
  // Only a rejected session means "signed out". A blip (API restarting, a timeout) is retried
  // once and then shown as an error, instead of quietly sending staff back to sign in.
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.account.me({});
    } catch (e) {
      if (e instanceof ORPCError && (e.status === 401 || e.status === 403)) return null;
      if (attempt >= 1) throw e;
    }
  }
});

/** Where this person stands with their shop application. Null for guests. */
export const getOnboarding = cache(async () => {
  if (!(await getMe())) return null;
  try {
    return await (await userApi()).onboarding.state({});
  } catch {
    return null;
  }
});

/** For the signed-in shop pages: guests go to sign in, shops that aren't live go to setup, riders to deliveries. */
export async function requireShop() {
  const me = await getMe();
  if (!me) redirect("/signin");
  const state = await getOnboarding();
  // The platform's own store is run from the admin panel (phase2plan.md 4.18); the onboarding page says so.
  if (state?.platformStore) redirect("/onboarding");
  if (state?.status === "active") return me;
  // Staff added to someone else's shop have no application of their own.
  if (state?.status === "none") {
    try {
      await (await userApi()).seller.home({});
      return me;
    } catch {
      if (me.roles.includes("rider")) redirect("/rider");
    }
  }
  redirect("/onboarding");
}

/** The shop dashboard data for this request, including the member's role and permissions. */
export const getShopHome = cache(async () => (await userApi()).seller.home({}));

/** Disputes waiting for the shop's reply (nav count and alert). Zero for roles without orders, or if the call fails. */
export const getDisputesWaiting = cache(async (): Promise<number> => {
  const home = await getShopHome();
  if (!home.me.permissions.includes("orders")) return 0;
  try {
    return (await (await userApi()).seller.disputes.list({ tab: "disputes", show: "open" })).counts.needsReply;
  } catch {
    return 0;
  }
});

/** For pages a staff role may not open: sends them to the dashboard instead of showing an error. */
export async function requirePermission(permission: SellerPermission) {
  await requireShop();
  const home = await getShopHome();
  if (!home.me.permissions.includes(permission)) redirect("/");
  return home;
}

/** Only same-site paths are allowed as a return target. */
export const safeNext = (next: string | string[] | undefined, fallback = "/") =>
  typeof next === "string" &&
  next.startsWith("/") &&
  !next.startsWith("//") &&
  !next.startsWith("/\\")
    ? next
    : fallback;
