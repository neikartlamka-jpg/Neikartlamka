import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { visitorHeaders } from "./visitor";
import { createApiClient, ORPCError } from "@toumun/api-client";

const baseUrl = process.env.API_URL ?? "http://localhost:4000";

/** API client acting as the signed-in staff member: forwards their cookies to the API. One per request. */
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

/** Staff roles that may open the panel (packages/auth STAFF_ROLES). What each may do is checked by the API. */
const STAFF = ["support", "finance", "catalog", "admin", "superadmin"];

/** Any staff role may enter the panel; customers, sellers and riders may not. */
export const isAdmin = (roles: readonly string[]) => roles.some((r) => STAFF.includes(r));

/**
 * Whether the API still accepts this staff session. `account.me` can answer from a cookie cache for a few
 * minutes after the API ended an idle (15 min) or old (12 h) admin session, so ask an admin procedure.
 */
/** `admin.me` once per request: the session check below and the shell's permissions (lib/staff.ts) share it. */
export const getAdminMe = cache(async () => (await userApi()).admin.me({}));

/**
 * "ok", "dead" (signed out, idle or 12 h), or the second step still to do: "setup" (first sign-in, no authenticator
 * yet) or "verify" (a session without the authenticator step, e.g. from the shop site; sign in again).
 */
export const adminSessionState = cache(async (): Promise<"ok" | "dead" | "setup" | "verify"> => {
  try {
    // admin.me: every staff role may call it, and it applies the same idle / absolute session limits and MFA.
    await getAdminMe();
    return "ok";
  } catch (e) {
    if (e instanceof ORPCError && (e.status === 401 || e.status === 403)) {
      const mfa = (e.data as { mfa?: unknown } | undefined)?.mfa;
      return mfa === "setup" ? "setup" : mfa === "verify" ? "verify" : "dead";
    }
    throw e;
  }
});

export const adminSessionAlive = cache(async () => (await adminSessionState()) === "ok");

/** The page asked for, without the base path (set by proxy.ts). */
const currentPath = async () => safeNext((await headers()).get("x-admin-path") ?? undefined, "/");

/** A signed-in admin with a live session (no terms check: for the consent page itself). */
export async function requireAdminSession() {
  const me = await getMe();
  // Keep the page asked for (a link from an alert or email), so sign-in brings staff back to it.
  const here = await currentPath();
  const back =
    here === "/" || here.startsWith("/consent") ? "" : `next=${encodeURIComponent(here)}`;
  if (!me) redirect(back ? `/signin?${back}` : "/signin");
  if (!isAdmin(me.roles)) redirect("/signin?denied=1");
  const state = await adminSessionState();
  // First sign-in: set up the authenticator app before anything else.
  if (state === "setup") redirect(back ? `/mfa/setup?${back}` : "/mfa/setup");
  if (state === "verify") redirect(back ? `/signin?mfa=1&${back}` : "/signin?mfa=1");
  if (state !== "ok") redirect(back ? `/signin?expired=1&${back}` : "/signin?expired=1");
  return me;
}

/**
 * For every admin page: guests go to sign in, everyone else without the admin role sees "no access", and staff
 * who haven't agreed to the current Terms of Use and Privacy Policy agree first (AD2: first sign-in, and again
 * when either changes version).
 */
export async function requireAdmin() {
  const me = await requireAdminSession();
  if (me.consentRequired) {
    const here = await currentPath();
    redirect(here === "/" ? "/consent" : `/consent?next=${encodeURIComponent(here)}`);
  }
  return me;
}

/** Only same-site paths are allowed as a return target. */
export const safeNext = (next: string | string[] | undefined, fallback = "/") =>
  typeof next === "string" &&
  next.startsWith("/") &&
  !next.startsWith("//") &&
  !next.startsWith("/\\")
    ? next
    : fallback;

/** Queue counts and headline numbers, shared by the shell (nav badges) and the overview page in one request. */
export const getOverview = cache(async () => (await userApi()).admin.overview({}));
