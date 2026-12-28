/**
 * Content Security Policy and security headers for the three websites (used by each app's `proxy.ts`).
 *
 * Scripts: only those carrying this request's nonce, plus whatever they load ('strict-dynamic'), so the
 * payment window, Google sign-in and Turnstile, which our own nonced code injects, keep working.
 * The host lists after 'strict-dynamic' are ignored by modern browsers and only help older ones.
 */

export interface CspOptions {
  nonce: string;
  dev: boolean;
  /** Origins the page talks to: the API, the media host, and so on. Blank or invalid values are skipped. */
  origins?: (string | null | undefined)[];
  /** Sentry DSN for browser error reports (its host is allowed for connect-src). */
  sentryDsn?: string | null;
  /**
   * Who may frame this site. "none" for the shop and seller sites; "self" where we frame our own pages; a list of
   * origins for the one page another of our sites shows in a frame (the admin's homepage preview).
   */
  frameAncestors?: FrameAncestors;
  /** Extra origins this page may frame (the admin frames the shop's homepage preview). */
  frameSources?: (string | null | undefined)[];
}

export type FrameAncestors = "none" | "self" | (string | null | undefined)[];

/** Payment provider: Cashfree (JS SDK v3 popup checkout and its API hosts; see docs/integrations.md). */
const PAYMENT_SCRIPT = ["https://sdk.cashfree.com"];
const PAYMENT_FRAME = [
  "https://sdk.cashfree.com",
  "https://api.cashfree.com",
  "https://sandbox.cashfree.com",
  "https://payments.cashfree.com",
];
const PAYMENT_CONNECT = [
  "https://sdk.cashfree.com",
  "https://api.cashfree.com",
  "https://sandbox.cashfree.com",
  "https://payments.cashfree.com",
];
const GOOGLE = ["https://accounts.google.com", "https://apis.google.com"];
const TURNSTILE = ["https://challenges.cloudflare.com"];

function originOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];

function ancestorsOf(fa: FrameAncestors): string[] {
  if (fa === "self") return ["'self'"];
  if (fa === "none") return ["'none'"];
  const list = uniq(fa.map(originOf));
  return list.length ? list : ["'none'"];
}

/** The policy as one header value. */
export function buildCsp({
  nonce,
  dev,
  origins = [],
  sentryDsn,
  frameAncestors = "none",
  frameSources = [],
}: CspOptions): string {
  const own = uniq(origins.map(originOf));
  const sentry = originOf(sentryDsn);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...PAYMENT_SCRIPT,
      ...GOOGLE,
      ...TURNSTILE,
      // React uses eval in development only, to rebuild server error stacks.
      ...(dev ? ["'unsafe-eval'"] : []),
    ],
    // Style attributes (React `style={}`) can't carry a nonce, so inline styles stay allowed.
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:", ...own],
    "font-src": ["'self'", "data:"],
    "connect-src": uniq([
      "'self'",
      ...own,
      sentry,
      ...PAYMENT_CONNECT,
      ...GOOGLE,
      ...TURNSTILE,
      ...(dev ? ["ws:", "wss:"] : []),
    ]),
    "frame-src": uniq(["'self'", ...frameSources.map(originOf), ...PAYMENT_FRAME, ...GOOGLE, ...TURNSTILE]),
    "worker-src": ["'self'", "blob:"],
    "media-src": ["'self'", ...own],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    // Payment pages may post back to the gateway (3-D Secure, UPI intent fallbacks).
    "form-action": uniq(["'self'", ...own, ...PAYMENT_FRAME]),
    "frame-ancestors": ancestorsOf(frameAncestors),
  };
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  // Local development runs on plain http (API on :4000); upgrading would break it.
  if (!dev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

/** Permissions the shop and seller sites use: camera (barcode scan, photos), location (address pin), payment. */
export const SITE_PERMISSIONS =
  "camera=(self), microphone=(), geolocation=(self), payment=(self), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=(), browsing-topics=(), interest-cohort=()";
/** The admin panel needs none of them. */
export const NO_PERMISSIONS =
  "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=(), browsing-topics=(), interest-cohort=()";

/** Two years, sub-domains included, eligible for the browsers' preload list (phase3plan.md section 5). */
export const HSTS = "max-age=63072000; includeSubDomains; preload";

/** Headers every HTML response gets, alongside the CSP. */
export function securityHeaders({
  dev,
  frameAncestors = "none",
  staffOnly = false,
}: {
  dev: boolean;
  frameAncestors?: FrameAncestors;
  /**
   * The admin panel: nothing is cached (a shared or stolen computer's back button shows no customer data), it is
   * kept out of search engines, opens no popups that need to talk back, and asks for no device permissions.
   */
  staffOnly?: boolean;
}): Record<string, string> {
  if (staffOnly)
    return {
      "X-Content-Type-Options": "nosniff",
      ...(Array.isArray(frameAncestors)
        ? {}
        : { "X-Frame-Options": frameAncestors === "self" ? "SAMEORIGIN" : "DENY" }),
      "Referrer-Policy": "same-origin",
      "Permissions-Policy": NO_PERMISSIONS,
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-site",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Robots-Tag": "noindex, nofollow",
      ...(dev ? {} : { "Strict-Transport-Security": HSTS }),
    };
  return {
    "X-Content-Type-Options": "nosniff",
    // A list of origins can only be said in the CSP (X-Frame-Options has no allow-list), so the header is left out.
    ...(Array.isArray(frameAncestors)
      ? {}
      : { "X-Frame-Options": frameAncestors === "self" ? "SAMEORIGIN" : "DENY" }),
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": SITE_PERMISSIONS,
    // Google sign-in and the payment window open popups that must be able to talk back.
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    ...(dev ? {} : { "Strict-Transport-Security": HSTS }),
  };
}

/** A fresh, unguessable nonce for one request (Web Crypto, so it runs in every runtime). */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
