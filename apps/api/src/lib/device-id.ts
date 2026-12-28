import { randomBytes } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { isProd } from "../env";
import { validDeviceId } from "./otp-guard";

/**
 * Which device a sign-in comes from (phase3plan.md section 3, new-device alerts). The phone apps send their install
 * id (`x-device-id`); websites get a random, HttpOnly device cookie with their first successful sign-in. The
 * id is handed to Better Auth in `x-tb-device` (set here, any client copy dropped, like the client address) and is
 * only ever stored hashed (lib/new-device.ts). It identifies a browser, not a person, and is not used for anything
 * else.
 */
export const AUTH_DEVICE_HEADER = "x-tb-device";
export const DEVICE_COOKIE = isProd ? "__Host-tb_did" : "tb_did";
const COOKIE_RE = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_AGE_S = 400 * 24 * 60 * 60;

const deviceOf = new WeakMap<Request, string>();

/** The device key for this request, once the middleware below has run. */
export const deviceKey = (c: Context): string | null => deviceOf.get(c.req.raw) ?? null;

/** On the sign-in routes: work out the device, and give a new browser its cookie with the response. */
export const deviceCookie: MiddlewareHandler = async (c, next) => {
  const app = c.req.header("x-device-id");
  let fresh: string | null = null;
  let key: string;
  if (validDeviceId(app)) key = `app:${app}`;
  else {
    const have = getCookie(c, DEVICE_COOKIE);
    if (have && COOKIE_RE.test(have)) key = `web:${have}`;
    else {
      fresh = randomBytes(18).toString("base64url");
      key = `web:${fresh}`;
    }
  }
  deviceOf.set(c.req.raw, key);
  await next();
  // Only a response that signs someone in (success, and it sets its own cookie) hands out the device cookie: a
  // failed or refused attempt must look exactly the same whoever the account is, and leaves nothing behind.
  if (!fresh || !c.res.ok || c.res.headers.getSetCookie().length === 0) return;
  c.res = new Response(c.res.body, c.res);
  c.res.headers.append(
    "set-cookie",
    `${DEVICE_COOKIE}=${fresh}; Path=/; Max-Age=${MAX_AGE_S}; HttpOnly; SameSite=Lax${isProd ? "; Secure" : ""}`,
  );
};
