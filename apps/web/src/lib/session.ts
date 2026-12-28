import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { visitorHeaders } from "./visitor";
import { createApiClient } from "@toumun/api-client";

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

/** The signed-in customer, or null. Skips the network when there is no session cookie. */
export const getMe = cache(async () => {
  if (!(await hasSessionCookie())) return null;
  try {
    return await (await userApi()).account.me({});
  } catch {
    return null;
  }
});

/** For pages that need an account: sends guests to sign in and back. */
export async function requireMe(returnTo: string) {
  const me = await getMe();
  if (!me) redirect(`/account?next=${encodeURIComponent(returnTo)}`);
  return me;
}

/** Only same-site paths are allowed as a return target. */
export const safeNext = (next: string | string[] | undefined, fallback = "/account") =>
  typeof next === "string" &&
  next.startsWith("/") &&
  !next.startsWith("//") &&
  !next.startsWith("/\\")
    ? next
    : fallback;
