import { hostname } from "node:os";
import { captureException, type CaptureOptions } from "@toumun/utils/sentry";
import { env } from "../env";

/** Reports an error to Sentry when SENTRY_DSN is set (PII is scrubbed in @toumun/utils/sentry). Never throws. */
export function reportError(error: unknown, opts: Omit<CaptureOptions, "environment" | "serverName"> = {}): void {
  if (!env.SENTRY_DSN) return;
  void captureException(env.SENTRY_DSN, error, { ...opts, environment: env.NODE_ENV, serverName: hostname() });
}
