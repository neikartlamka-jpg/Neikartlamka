"use client";

import { useState } from "react";
import { Check, Copy } from "@/components/icons";
import { useT } from "@toumun/i18n/react";

export function CopyCode({ code }: { code: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        } catch {
          /* clipboard blocked: the code is visible anyway */
        }
      }}
      className="relative z-10 inline-flex h-8 items-center gap-1.5 rounded-xs border border-dashed border-control px-2 font-mono text-caption font-semibold tracking-wide text-ink transition-colors hover:border-ink hover:bg-sunken"
      aria-label={copied ? t("web.buyBox.copiedCode", { code }) : t("web.buyBox.copyCode", { code })}
    >
      {code}
      {copied ? <Check size={14} weight="bold" aria-hidden /> : <Copy size={14} aria-hidden />}
      <span className="sr-only" aria-live="polite">
        {copied ? t("web.buyBox.copied") : ""}
      </span>
    </button>
  );
}
