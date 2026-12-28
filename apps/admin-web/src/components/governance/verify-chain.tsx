"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { CheckCircle, ShieldCheck, WarningOctagon } from "@phosphor-icons/react";
import type { AuditChainCheck } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { clientApi } from "@/lib/client-api";
import { dateTime } from "@/lib/format";

/** "Check the log is intact": walks the whole hash chain on the server and says what it found. */
export function VerifyChain() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AuditChainCheck | null>(null);
  const [error, setError] = useState(false);

  async function run() {
    setBusy(true);
    setError(false);
    setResult(null);
    try {
      setResult(await clientApi.admin.audit.verifyChain({}));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="secondary" onClick={run} loading={busy}>
          {busy ? null : <ShieldCheck size={18} aria-hidden />}
          {busy ? ta("admin.audit.verifying") : ta("admin.audit.verify")}
        </Button>
        <p className="text-caption text-ink-3">{ta("admin.audit.verifyHint")}</p>
      </div>
      <div aria-live="polite" className="min-w-0">
        {result?.ok ? (
          <p className="flex items-start gap-2 rounded-sm bg-success-subtle px-3 py-2.5 text-body-sm text-success">
            <CheckCircle size={18} weight="fill" aria-hidden className="mt-px shrink-0" />
            <span>
              {ta("admin.audit.verifyOk", {
                count: result.checked.toLocaleString("en-IN"),
                when: dateTime(result.checkedAt),
              })}
            </span>
          </p>
        ) : result ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
          >
            <WarningOctagon size={18} weight="fill" aria-hidden className="mt-px shrink-0" />
            <span className="break-words">
              {result.brokenAt != null
                ? ta("admin.audit.verifyBroken", {
                    seq: result.brokenAt,
                    problem: result.problem ?? "",
                  })
                : ta("admin.audit.verifyBrokenNoSeq", { problem: result.problem ?? "" })}
            </span>
          </p>
        ) : error ? (
          <p
            role="alert"
            className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
          >
            {ta("admin.audit.verifyError")}
          </p>
        ) : null}
      </div>
    </div>
  );
}
