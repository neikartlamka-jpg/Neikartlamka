import { ta, type AdminKey } from "@toumun/i18n/admin";
import type { ReactNode } from "react";
import type {
  PayoutBlocker,
  PayoutRunStatus,
  PayoutStatus,
  SettlementProviderName,
} from "@toumun/contracts";
import { cn, type Tone } from "@toumun/ui-web";
import { Chip } from "@/components/ui";
import { money } from "@/lib/format";

/** Shared bits for the money pages: status chips, signed amounts, page numbers. Server and client safe. */

export const pageOf = (v: string | undefined) =>
  Math.min(1000, Math.max(1, Math.floor(Number(v)) || 1));

export const RUN_TONE: Record<PayoutRunStatus, Tone> = {
  draft: "neutral",
  pending_approval: "warning",
  approved: "navy",
  processing: "info",
  completed: "success",
  failed: "danger",
  cancelled: "neutral",
};
export const PAYOUT_TONE: Record<PayoutStatus, Tone> = {
  scheduled: "neutral",
  processing: "info",
  paid: "success",
  failed: "danger",
  on_hold: "warning",
};
export const ORDER_STATE_TONE: Record<string, Tone> = {
  eligible: "success",
  return_window: "info",
  on_hold: "warning",
  not_delivered: "neutral",
  in_payout: "navy",
  paid: "neutral",
};

export const RunChip = ({ status }: { status: PayoutRunStatus }) => (
  <Chip tone={RUN_TONE[status]}>{ta(`admin.money.runStatus.${status}` as AdminKey)}</Chip>
);
export const PayoutChip = ({ status }: { status: PayoutStatus }) => (
  <Chip tone={PAYOUT_TONE[status]}>{ta(`admin.money.payoutStatus.${status}` as AdminKey)}</Chip>
);
export const OrderStateChip = ({ state }: { state: string }) => (
  <Chip tone={ORDER_STATE_TONE[state] ?? "neutral"}>
    {ta(`admin.money.orderState.${state}` as AdminKey)}
  </Chip>
);
export const BlockerChip = ({ blocker }: { blocker: PayoutBlocker }) => (
  <Chip tone={blocker === "seller_hold" || blocker === "suspended" ? "warning" : "neutral"}>
    {ta(`admin.money.blocker.${blocker}` as AdminKey)}
  </Chip>
);
export const providerLabel = (p: SettlementProviderName) =>
  ta(`admin.money.provider.${p}` as AdminKey);
export const journalKindLabel = (k: string) => ta(`admin.money.journalKind.${k}` as AdminKey);

/** ₹ with a sign when it can go either way: "+₹250.00", "−₹120.00". */
export function signedMoney(paise: number) {
  if (paise === 0) return money(0);
  return `${paise > 0 ? "+" : "−"}${money(Math.abs(paise))}`;
}

/** A right-aligned amount in a table cell (tabular figures), red when negative. */
export function Amount({
  paise,
  signed = false,
  strong = false,
  className,
}: {
  paise: number;
  signed?: boolean;
  strong?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "num whitespace-nowrap",
        strong && "font-semibold",
        paise < 0 && "text-danger",
        className,
      )}
    >
      {signed ? signedMoney(paise) : money(paise)}
    </span>
  );
}

/** Two-line cell: main text and a quiet line under it. */
export function Stack({
  main,
  sub,
  className,
}: {
  main: ReactNode;
  sub?: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("block min-w-0", className)}>
      <span className="block truncate">{main}</span>
      {sub ? <span className="block truncate text-caption text-ink-3">{sub}</span> : null}
    </span>
  );
}

/** A quiet banner for read-only staff and other page notices. */
export function Notice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "warning" | "danger";
}) {
  return (
    <p
      className={cn(
        "mb-4 rounded-md border px-4 py-3 text-body-sm text-ink",
        tone === "info" && "border-line bg-info-subtle",
        tone === "warning" && "border-warning/20 bg-warning-subtle",
        tone === "danger" && "border-danger/20 bg-danger-subtle",
      )}
    >
      {children}
    </p>
  );
}
