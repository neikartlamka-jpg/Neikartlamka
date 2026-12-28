import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { allowedOrigins } from "../env";

/**
 * Cross-site request check for everything that changes data (phase3plan.md section 5, CSRF). Cookies are already
 * SameSite=Lax and CORS lets only our three websites read answers; this refuses the write itself:
 *  - a browser request whose Origin isn't one of our websites (including the opaque "null" origin);
 *  - a browser request with no Origin that the browser itself marks as coming from another site
 *    (Sec-Fetch-Site: cross-site).
 * The phone apps and our websites' servers send neither header and are let through; they authenticate with a
 * bearer token or never carry a person's cookie. Reads (GET/HEAD/OPTIONS) are not checked here.
 */
export const sameSiteWrites: MiddlewareHandler = async (c, next) => {
  const method = c.req.method;
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
  const origin = c.req.header("origin");
  if (origin !== undefined) {
    if (!allowedOrigins.includes(origin)) return c.json({ message: "This request came from another website." }, 403);
  } else if (c.req.header("sec-fetch-site") === "cross-site") {
    return c.json({ message: "This request came from another website." }, 403);
  }
  return next();
};

/** Request size limits, counted while the body streams in (also for chunked uploads that declare no size). */
export const BODY_LIMITS = {
  /** oRPC calls, sign-in and other JSON: the largest real input is a few hundred kilobytes. */
  json: 2 * 1024 * 1024,
  /** Photo and document uploads: 8 MB files plus the form's own bytes. */
  upload: 9 * 1024 * 1024,
  /** Payment and messaging webhooks. */
  webhook: 512 * 1024,
} as const;

const tooLarge = (max: number): MiddlewareHandler =>
  bodyLimit({
    maxSize: max,
    onError: (c) => c.json({ message: "This request is too large." }, 413),
  });

export const jsonBodyLimit = tooLarge(BODY_LIMITS.json);
export const uploadBodyLimit = tooLarge(BODY_LIMITS.upload);
export const webhookBodyLimit = tooLarge(BODY_LIMITS.webhook);
