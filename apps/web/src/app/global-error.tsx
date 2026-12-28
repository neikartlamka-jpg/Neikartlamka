"use client";

import { useEffect } from "react";
import { useT } from "@toumun/i18n/react";
import "./globals.css";

/**
 * Last-resort screen when the root layout itself fails. It replaces the whole document, so it brings its
 * own <html>, <body> and styles, and uses plain links (the app's router may be what broke).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  // Outside the root layout there is no PreferencesProvider, so this is always English.
  const t = useT();
  const digest =
    error && typeof error === "object" && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  // Every page ships this boundary, so the reporter loads only when it is actually needed.
  useEffect(() => {
    void import("@toumun/utils/sentry").then(({ captureException }) =>
      captureException(process.env.NEXT_PUBLIC_SENTRY_DSN, error, {
        environment: process.env.NODE_ENV,
        tags: { app: "web", boundary: "global-error" },
      }),
    ).catch(() => {});
  }, [error]);

  return (
    <html lang="en-IN">
      <body className="flex min-h-dvh items-center justify-center bg-canvas p-4 font-sans text-ink antialiased">
        <title>{t("web.error.globalDocTitle")}</title>
        <main
          role="alert"
          aria-labelledby="ge-title"
          className="max-w-lg w-full overflow-hidden rounded-md bg-surface text-center shadow-e1 ring-1 ring-line/70"
        >
          <div aria-hidden="true" className="h-1.5 bg-navy" />
          <div className="px-6 py-10 sm:px-10">
            <p className="text-body-sm font-semibold text-navy">NEIKart</p>
            <h1 id="ge-title" className="mt-2 text-h1 font-semibold text-balance">
              {t("web.error.globalTitle")}
            </h1>
            <p className="max-w-sm mx-auto mt-2 text-body text-ink-2">
              {t("web.error.globalBody")}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={retry}
                className="inline-flex h-11 items-center rounded-sm bg-navy px-5 text-body-sm font-semibold text-white hover:bg-navy-pressed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
              >
                {t("common.retry")}
              </button>
              {/* A full page load, not client navigation: the router may be what failed. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a
                href="/"
                className="inline-flex h-11 items-center rounded-sm border border-control px-5 text-body-sm font-semibold text-ink hover:border-ink hover:bg-sunken"
              >
                {t("web.error.goHome")}
              </a>
            </div>
            {digest ? <p className="mt-6 text-caption text-ink-3">{t("web.error.reference", { digest })}</p> : null}
          </div>
        </main>
      </body>
    </html>
  );
}
