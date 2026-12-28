"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { Copy } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";

/** A long link that wraps instead of overflowing, with a Copy button. */
export function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
      <code
        data-testid="invite-link"
        className="font-mono min-w-0 flex-1 rounded-xs bg-surface px-2 py-1.5 text-caption break-all text-ink"
      >
        {link}
      </code>
      <Button
        variant="secondary"
        size="sm"
        onClick={async () => {
          await navigator.clipboard?.writeText(link).catch(() => undefined);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        <Copy size={14} aria-hidden />
        <span aria-live="polite">
          {copied ? ta("admin.staff.copied") : ta("admin.staff.copyLink")}
        </span>
      </Button>
    </div>
  );
}
