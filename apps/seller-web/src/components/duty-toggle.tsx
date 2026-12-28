"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ts } from "@toumun/i18n/seller";
import { cn } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";

/** On duty = new deliveries are offered to this rider. */
export function DutyToggle({
  onDuty,
  termsAccepted = true,
}: {
  onDuty: boolean;
  termsAccepted?: boolean;
}) {
  const router = useRouter();
  const [on, setOn] = useState(onDuty);
  const [agree, setAgree] = useState(false);
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="rounded-sm border border-line bg-surface p-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-body font-semibold text-ink">
            {on ? ts("seller.rider.onDutyTitle") : ts("seller.rider.offDutyTitle")}
          </p>
          <p className="text-body-sm text-ink-2">
            {on ? ts("seller.rider.onDutyHint") : ts("seller.rider.offDutyHint")}
          </p>
          {error ? (
            <p role="alert" className="mt-1 text-body-sm text-danger">
              {error}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={ts("seller.rider.onDuty")}
          disabled={busy}
          onClick={async () => {
            const next = !on;
            if (next && !termsAccepted && !agree) {
              setError(ts("seller.rider.acceptTermsFirst"));
              return;
            }
            setOn(next);
            setBusy(true);
            setError(null);
            try {
              await clientApi.rider.setOnDuty({
                onDuty: next,
                acceptTerms: next && !termsAccepted ? true : undefined,
                channel: "web",
              });
              router.refresh();
            } catch (e) {
              setOn(!next);
              setError(errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
          className={cn(
            "relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors duration-150",
            on ? "bg-success" : "bg-control",
          )}
        >
          <span
            className={cn(
              "inline-block size-6 rounded-full bg-white shadow-e1 transition-transform duration-150",
              on ? "translate-x-7" : "translate-x-1",
            )}
          />
        </button>
      </div>
      {!termsAccepted ? (
        <label className="mt-3 flex items-start gap-3 border-t border-line pt-3 text-body-sm text-ink">
          <input
            type="checkbox"
            checked={agree}
            onChange={(e) => setAgree(e.currentTarget.checked)}
            className="mt-0.5 size-5 shrink-0 accent-navy"
          />
          <span>
            {/* The two links sit inside one message; split it around their placeholders. */}
            {ts("seller.rider.termsAgreeFirstDuty")
              .split(/(\{terms\}|\{privacy\})/)
              .map((part, i) =>
                part === "{terms}" || part === "{privacy}" ? (
                  <a
                    key={i}
                    href={`${site}/legal/${part === "{terms}" ? "rider-terms" : "privacy"}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium underline underline-offset-2"
                  >
                    {part === "{terms}"
                      ? ts("seller.rider.riderTerms")
                      : ts("seller.common.privacyPolicy")}
                  </a>
                ) : (
                  part
                ),
              )}
          </span>
        </label>
      ) : null}
    </div>
  );
}
