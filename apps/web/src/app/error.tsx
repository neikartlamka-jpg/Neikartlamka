"use client";

import Link from "@/components/link";
import { ArrowClockwise, WarningCircle } from "@/components/icons";
import { Button, buttonClass } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useT();
  return (
    <div className="container-page pt-4 sm:pt-8">
      <section
        role="alert"
        aria-labelledby="err-title"
        className="max-w-2xl mx-auto rounded-md bg-surface px-5 py-10 text-center shadow-e1 ring-1 ring-line/70 sm:px-10 sm:py-14"
      >
        <span className="mx-auto inline-flex size-14 items-center justify-center rounded-full bg-warning-subtle text-warning">
          <WarningCircle size={30} aria-hidden />
        </span>
        <h1 id="err-title" className="mt-4 text-h1 font-semibold text-balance text-ink">
          {t("web.error.title")}
        </h1>
        <p className="max-w-md mx-auto mt-2 text-body text-ink-2">
          {t("web.error.body")}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button onClick={reset}>
            <ArrowClockwise size={18} aria-hidden /> {t("common.retry")}
          </Button>
          <Link href="/" className={buttonClass({ variant: "secondary" })}>
            {t("web.error.goHome")}
          </Link>
        </div>
        {error.digest ? (
          <p className="mt-6 text-caption text-ink-3">{t("web.error.reference", { digest: error.digest })}</p>
        ) : null}
      </section>
    </div>
  );
}
