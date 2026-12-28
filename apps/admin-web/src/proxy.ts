import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, createNonce, securityHeaders } from "@toumun/utils/csp";

/**
 * Per-request CSP nonce and security headers. Next reads the nonce from the request's CSP header and puts
 * it on its own scripts; pages render per request (the root layout reads the request), so every page gets one.
 */
export function proxy(request: NextRequest) {
  const nonce = createNonce();
  const dev = process.env.NODE_ENV === "development";
  const csp = buildCsp({
    nonce,
    dev,
    // Nothing frames the admin panel, not even itself (it only frames the customer site's preview).
    frameAncestors: "none",
    // Website → Homepage shows the customer site's draft preview in a frame.
    frameSources: [process.env.NEXT_PUBLIC_SITE_URL ?? (dev ? "http://localhost:3000" : null)],
    origins: [
      process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000",
      process.env.NEXT_PUBLIC_MEDIA_URL ?? "http://localhost:4000/media",
      process.env.NEXT_PUBLIC_ADMIN_URL,
    ],
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // The page asked for (without the base path), so sign-in and consent can send staff back to it.
  requestHeaders.set("x-admin-path", request.nextUrl.pathname + request.nextUrl.search);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  for (const [k, v] of Object.entries(securityHeaders({ dev, frameAncestors: "none", staffOnly: true })))
    response.headers.set(k, v);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not static files, images, icons or the well-known files.
      source:
        "/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|brand/|\\.well-known/|.*\\.(?:png|jpg|jpeg|webp|avif|svg|ico|txt|xml|json|webmanifest)$).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
