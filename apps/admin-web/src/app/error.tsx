"use client";

import { ta } from "@toumun/i18n/admin";
import { Button } from "@toumun/ui-web";

export default function Error({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main
      id="main"
      className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-4 text-center"
    >
      <h1 className="text-h2 font-semibold">{ta("admin.error.title")}</h1>
      <p className="max-w-sm text-body-sm text-ink-2">{ta("admin.error.body")}</p>
      <Button onClick={reset} className="mt-3">
        {ta("admin.common.tryAgain")}
      </Button>
    </main>
  );
}
