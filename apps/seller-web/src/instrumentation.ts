import type { Instrumentation } from "next";
import { captureException } from "@toumun/utils/sentry";

/**
 * Server-side errors (pages, route handlers, server actions, proxy) go to Sentry when SENTRY_DSN or
 * NEXT_PUBLIC_SENTRY_DSN is set. Only the path (no query), method and route are sent; never headers or cookies,
 * and phone numbers, emails and codes are scrubbed from the message.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  await captureException(dsn, error, {
    environment: process.env.NODE_ENV,
    tags: {
      app: "seller-web",
      runtime: process.env.NEXT_RUNTIME,
      routePath: context.routePath,
      routeType: context.routeType,
      router: context.routerKind,
    },
    request: { method: request.method, path: request.path },
  });
};
