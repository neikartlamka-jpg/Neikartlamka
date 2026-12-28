"use client";

/**
 * Masked personal data with a logged "Reveal" (phase2plan.md 2: PII masking). Phone numbers, addresses, PAN and
 * bank details stay masked; revealing calls `admin.reveal`, which checks `pii.reveal` and writes the audit log.
 * Staff without the permission see only the masked value.
 *
 *   <Reveal masked="+91 98•••••101" entityType="customer" entityId={c.id} field="phone" />
 */
import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { Copy, Eye, EyeSlash } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { core, type RevealEntity, type RevealField } from "@/lib/admin-core";
import { useCan } from "./staff";
import { toast } from "./toast";

export function Reveal({
  masked,
  entityType,
  entityId,
  field,
  className,
  multiline = false,
}: {
  masked: string;
  entityType: RevealEntity;
  entityId: string;
  field: RevealField;
  className?: string;
  /** Addresses: keep line breaks. */
  multiline?: boolean;
}) {
  const allowed = useCan("pii.reveal");
  const [value, setValue] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const what = ta(`admin.reveal.field.${field}`);
  const btn =
    "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-sm px-2 text-caption font-medium text-navy hover:bg-navy-subtle disabled:cursor-not-allowed disabled:text-ink-3 disabled:hover:bg-transparent";

  async function reveal() {
    if (value !== null) return setShown(true);
    setBusy(true);
    try {
      const r = await core(clientApi).reveal({ entityType, entityId, field });
      setValue(r.value);
      setShown(true);
    } catch (e) {
      toast(errorMessage(e, ta("admin.reveal.denied")), "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span
      className={cn("inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5", className)}
    >
      <span
        aria-live="polite"
        className={cn(
          "num min-w-0 text-body-sm text-ink",
          multiline ? "whitespace-pre-line" : "break-all",
        )}
      >
        {shown && value !== null ? value : masked}
      </span>
      {allowed ? (
        shown ? (
          <>
            <button type="button" className={btn} onClick={() => setShown(false)}>
              <EyeSlash size={14} aria-hidden />
              {ta("admin.reveal.hide")}
            </button>
            <button
              type="button"
              className={btn}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(value ?? "");
                  toast(ta("admin.reveal.copied"));
                } catch {
                  /* clipboard blocked: the value is on screen */
                }
              }}
            >
              <Copy size={14} aria-hidden />
              {ta("admin.reveal.copy")}
            </button>
          </>
        ) : (
          <button
            type="button"
            className={btn}
            onClick={reveal}
            disabled={busy}
            aria-busy={busy || undefined}
            aria-label={ta("admin.reveal.revealLabel", { field: what })}
            title={ta("admin.reveal.logged")}
          >
            <Eye size={14} aria-hidden />
            {ta("admin.reveal.reveal")}
          </button>
        )
      ) : null}
    </span>
  );
}
