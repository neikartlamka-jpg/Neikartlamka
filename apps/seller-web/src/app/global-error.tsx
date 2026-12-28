"use client";

import { useEffect } from "react";
import { captureException } from "@toumun/utils/sentry";
import "./globals.css";
import { ts } from "@toumun/i18n/seller";

/**
 * Last-resort screen when the root layout itself fails. It replaces the whole document, so it brings its
 * own <html>, <body> and styles, and uses plain links (the app's router may be what broke).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest =
    error && typeof error === "object" && "digest" in error && typeof error.digest === "string"
      ? error.digest
      : null;

  useEffect(() => {
    void captureException(process.env.NEXT_PUBLIC_SENTRY_DSN, error, {
      environment: process.env.NODE_ENV,
      tags: { app: "seller-web", boundary: "global-error" },
    });
  }, [error]);

  return (
    <html lang="en-IN">
      <body className="flex min-h-dvh items-center justify-center bg-canvas p-4 font-sans text-ink antialiased">
        <title>{ts("seller.errors.globalTitle")}</title>
        <main
          role="alert"
          aria-labelledby="ge-title"
          className="max-w-lg w-full overflow-hidden rounded-md bg-surface text-center shadow-e1 ring-1 ring-line/70"
        >
          <div aria-hidden="true" className="h-1.5 bg-navy" />
          <div className="px-6 py-10 sm:px-10">
            <p className="text-body-sm font-semibold text-navy">NEIKart for shops</p>
            <h1 id="ge-title" className="mt-2 text-h1 font-semibold text-balance">
              {ts("seller.errors.globalHeading")}
            </h1>
            <p className="max-w-sm mx-auto mt-2 text-body text-ink-2">
              {ts("seller.errors.globalBody")}
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={retry}
                className="inline-flex h-11 items-center rounded-sm bg-navy px-5 text-body-sm font-semibold text-white hover:bg-navy-pressed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy"
              >
                {ts("seller.common.tryAgain")}
              </button>
              {/* A full page load, not client navigation: the router may be what failed. */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a
                href="/"
                className="inline-flex h-11 items-center rounded-sm border border-control px-5 text-body-sm font-semibold text-ink hover:border-ink hover:bg-sunken"
              >
                {ts("seller.common.goToDashboard")}
              </a>
            </div>
            {digest ? <p className="mt-6 text-caption text-ink-3">{ts("seller.errors.reference", { digest })}</p> : null}
          </div>
        </main>
      </body>
    </html>
  );
}
