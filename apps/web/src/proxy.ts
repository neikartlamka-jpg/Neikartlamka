import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, createNonce, securityHeaders, type FrameAncestors } from "@toumun/utils/csp";

/**
 * Per-request CSP nonce and security headers. Next reads the nonce from the request's CSP header and puts
 * it on its own scripts; pages render per request (the root layout reads the request), so every page gets one.
 */
export function proxy(request: NextRequest) {
  const nonce = createNonce();
  const dev = process.env.NODE_ENV === "development";
  // The homepage draft preview is the one page the admin panel may show in a frame; every other page refuses framing.
  const frameAncestors: FrameAncestors = request.nextUrl.pathname.startsWith("/preview/")
    ? [process.env.NEXT_PUBLIC_ADMIN_URL ?? (dev ? "http://localhost:3002" : null)]
    : "none";
  const csp = buildCsp({
    nonce,
    dev,
    frameAncestors,
    origins: [
      process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000",
      process.env.NEXT_PUBLIC_MEDIA_URL ?? "http://localhost:4000/media",
      process.env.NEXT_PUBLIC_SITE_URL,
      process.env.NEXT_PUBLIC_SELLER_URL,
    ],
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  for (const [k, v] of Object.entries(securityHeaders({ dev, frameAncestors })))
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
