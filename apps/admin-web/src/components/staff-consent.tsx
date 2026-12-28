"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowSquareOut } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { rich } from "@/lib/rich";

/** The agreement step before the panel (AD2). Recorded in the same consents log as every customer and seller. */
export function StaffConsent({
  next,
  name,
  termsUrl,
  privacyUrl,
}: {
  /** Same-site path to return to (already checked by the page). */
  next: string;
  name: string;
  termsUrl: string;
  privacyUrl: string;
}) {
  const router = useRouter();
  const id = useId();
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!agreed) {
      setError(ta("admin.consent.tickBox"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await clientApi.account.acceptConsent({ channel: "web" });
      router.replace(next);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err, ta("admin.consent.saveFailed")));
      setBusy(false);
    }
  }

  const link =
    "inline-flex items-center gap-0.5 font-medium text-navy underline underline-offset-2 hover:text-navy-pressed";
  return (
    <form onSubmit={onSubmit} noValidate>
      <h1 className="text-h2 font-semibold text-ink">{ta("admin.consent.title")}</h1>
      <p className="mt-2 text-body-sm text-ink-2">
        {name ? ta("admin.consent.introNamed", { name }) : ta("admin.consent.intro")}
      </p>
      <label
        htmlFor={id}
        className="mt-6 flex cursor-pointer items-start gap-3 rounded-sm border border-line p-4 text-body-sm text-ink transition-colors duration-150 has-checked:border-navy has-checked:bg-navy-subtle/40"
      >
        <input
          id={id}
          type="checkbox"
          checked={agreed}
          onChange={(e) => {
            setAgreed(e.target.checked);
            if (e.target.checked) setError(null);
          }}
          aria-describedby={error ? `${id}-error` : undefined}
          className="mt-0.5 size-4 shrink-0 accent-navy"
        />
        <span>
          {rich(ta("admin.consent.agree"), {
            terms: (
              <a href={termsUrl} target="_blank" rel="noreferrer" className={link}>
                {ta("admin.consent.terms")}
                <ArrowSquareOut size={12} aria-hidden />
                <span className="sr-only"> {ta("admin.common.opensInNewTab")}</span>
              </a>
            ),
            privacy: (
              <a href={privacyUrl} target="_blank" rel="noreferrer" className={link}>
                {ta("admin.consent.privacy")}
                <ArrowSquareOut size={12} aria-hidden />
                <span className="sr-only"> {ta("admin.common.opensInNewTab")}</span>
              </a>
            ),
          })}
        </span>
      </label>
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-3 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
        >
          {error}
        </p>
      ) : null}
      <Button type="submit" size="lg" full loading={busy} className="mt-6">
        {ta("admin.consent.submit")}
      </Button>
      <p className="mt-4 text-caption text-ink-3">{ta("admin.consent.recorded")}</p>
    </form>
  );
}
