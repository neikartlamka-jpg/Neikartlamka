"use client";

import { Button } from "@toumun/ui-web";
import { ts } from "@toumun/i18n/seller";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center"
    >
      <h1 className="text-h1 font-semibold text-ink">{ts("seller.common.somethingWentWrong")}</h1>
      <p className="max-w-sm text-body-sm text-ink-2">
        {ts("seller.errors.pageLoadFailed")}
      </p>
      <Button className="mt-2" onClick={reset}>
        {ts("seller.common.tryAgain")}
      </Button>
    </main>
  );
}
