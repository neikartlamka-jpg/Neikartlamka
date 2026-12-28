import type { ReactNode } from "react";
import { LockKey } from "@phosphor-icons/react/ssr";
import { SelvedgeStripe } from "@toumun/ui-web";
import { getT } from "@/lib/prefs";

/**
 * The one card every sign-in, sign-up and password screen sits in: a single left-aligned column,
 * about 400 px wide, under a thin selvedge edge. `aside` (benefits) shows beside it on large
 * screens only; on phones a two-line strip under the card says the same in short.
 */
export async function AuthShell({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  const t = await getT();
  return (
    <div className="container-page pt-4 pb-10 md:pt-10 lg:pt-14">
      <div className="mx-auto flex max-w-[56rem] flex-col items-stretch gap-4 lg:flex-row lg:items-start lg:justify-center lg:gap-10">
        <div className="w-full lg:max-w-[26rem]">
          <div className="overflow-hidden rounded-lg bg-surface shadow-e1 ring-1 ring-line/70">
            <SelvedgeStripe height={4} />
            <div className="px-5 pt-6 pb-6 sm:px-8 sm:pt-8 sm:pb-8">{children}</div>
          </div>
          <p className="mt-3 flex items-start gap-2 px-1 text-caption text-ink-3">
            <LockKey size={14} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
            {t("web.auth.privacyNote")}
          </p>
        </div>
        {aside}
      </div>
    </div>
  );
}
