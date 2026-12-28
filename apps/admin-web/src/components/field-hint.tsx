/**
 * A short rule under a field ("Between 1 and 40%", "Shown to the shop"). Server and client safe.
 * Tie it to the input with aria-describedby:
 *
 *   <input id="rate" aria-describedby="rate-hint" … />
 *   <FieldHint id="rate-hint">Between 1 and 40%. Applies to new orders only.</FieldHint>
 *   <FieldHint id="rate-err" tone="error">Enter a number from 1 to 40.</FieldHint>
 */
import type { ReactNode } from "react";
import { Info, WarningCircle } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";

export function FieldHint({
  id,
  children,
  tone = "hint",
  className,
}: {
  id?: string;
  children: ReactNode;
  tone?: "hint" | "error";
  className?: string;
}) {
  const Icon = tone === "error" ? WarningCircle : Info;
  return (
    <p
      id={id}
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "mt-1.5 flex items-start gap-1.5 text-caption",
        tone === "error" ? "font-medium text-danger" : "text-ink-3",
        className,
      )}
    >
      <Icon
        size={14}
        weight={tone === "error" ? "fill" : "regular"}
        aria-hidden
        className="mt-px shrink-0"
      />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
