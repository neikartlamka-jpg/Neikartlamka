import type { ReactNode } from "react";
import { cn } from "./cn";

export type Tone = "neutral" | "navy" | "success" | "warning" | "danger" | "info";

const tones: Record<Tone, string> = {
  neutral: "bg-sunken text-ink-2",
  navy: "bg-navy-subtle text-navy",
  success: "bg-success-subtle text-success",
  warning: "bg-warning-subtle text-warning",
  danger: "bg-danger-subtle text-danger",
  info: "bg-info-subtle text-info",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-xs px-2 text-caption font-medium", tones[tone], className)}>
      {children}
    </span>
  );
}
