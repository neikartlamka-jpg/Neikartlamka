/**
 * Small pieces shared by the sellers pages (list, approval queue, seller page, view as seller, register):
 * check names and states, the "Registered by staff" marker, bank verification words and number formats.
 * Server and client safe (no hooks, SSR icons).
 */
import { ta } from "@toumun/i18n/admin";
import { CheckCircle, Info, UserPlus, WarningCircle, XCircle } from "@phosphor-icons/react/ssr";
import type { CheckState, SellerCheck, SellerReview } from "@toumun/contracts";
import { cn, type Tone } from "@toumun/ui-web";
import { Chip } from "./ui";

/** The five things a reviewer confirms before approving, in the order of SELLER_CHECKS. */
export const CHECK_LABEL: Record<SellerCheck, string> = {
  pan_name: ta("admin.sel.check.panName"),
  gstin: ta("admin.sel.check.gstin"),
  bank: ta("admin.sel.check.bank"),
  shop_photo: ta("admin.sel.check.shopPhoto"),
  location: ta("admin.sel.check.location"),
};

const STATE: Record<CheckState, { label: string; cls: string; Icon: typeof Info }> = {
  pass: {
    label: ta("admin.sel.check.state.pass"),
    cls: "bg-success-subtle text-success ring-success/20",
    Icon: CheckCircle,
  },
  fail: {
    label: ta("admin.sel.check.state.fail"),
    cls: "bg-danger-subtle text-danger ring-danger/20",
    Icon: XCircle,
  },
  warn: {
    label: ta("admin.sel.check.state.warn"),
    cls: "bg-warning-subtle text-warning ring-warning/20",
    Icon: WarningCircle,
  },
  manual: {
    label: ta("admin.sel.check.state.manual"),
    cls: "bg-sunken text-ink-2 ring-line",
    Icon: Info,
  },
};

/** What the system found for one check: an icon and words, never colour alone. */
export function CheckChip({ state }: { state: CheckState }) {
  const s = STATE[state];
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-caption font-medium whitespace-nowrap ring-1 ring-inset",
        s.cls,
      )}
    >
      <s.Icon size={14} weight="bold" aria-hidden />
      {s.label}
    </span>
  );
}

/** Shown on applications staff filled in for a shopkeeper ("Register a seller"). */
export function StaffMarker({ by, className }: { by?: string | null; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-navy-subtle px-2 text-caption font-medium whitespace-nowrap text-navy ring-1 ring-navy/15 ring-inset",
        className,
      )}
    >
      <UserPlus size={14} aria-hidden />
      {by ? ta("admin.sel.staffMarkerBy", { name: by }) : ta("admin.sel.staffMarker")}
    </span>
  );
}

type Verification = NonNullable<SellerReview["payout"]>["verification"];
export const VERIFICATION: Record<Verification, { label: string; tone: Tone; help: string }> = {
  verified: {
    label: ta("admin.sel.bank.verified"),
    tone: "success",
    help: ta("admin.sel.bank.verifiedHelp"),
  },
  failed: {
    label: ta("admin.sel.bank.failed"),
    tone: "danger",
    help: ta("admin.sel.bank.failedHelp"),
  },
  pending: {
    label: ta("admin.sel.bank.pending"),
    tone: "warning",
    help: ta("admin.sel.bank.pendingHelp"),
  },
  not_configured: {
    label: ta("admin.sel.bank.notConfigured"),
    tone: "neutral",
    help: ta("admin.sel.bank.notConfiguredHelp"),
  },
};

export function VerificationChip({ state }: { state: Verification }) {
  const v = VERIFICATION[state];
  return <Chip tone={v.tone}>{v.label}</Chip>;
}

export const BUSINESS_LABEL: Record<string, string> = {
  individual: ta("admin.sellers.business.individual"),
  proprietorship: ta("admin.sellers.business.proprietorship"),
  partnership: ta("admin.sellers.business.partnership"),
  llp: ta("admin.sellers.business.llp"),
  company: ta("admin.sellers.business.company"),
};

/** 42 → "42 min", 95 → "1 h 35 min"; null → "—". */
export function minutesText(m: number | null | undefined): string {
  if (m === null || m === undefined) return "—";
  const r = Math.round(m);
  if (r < 60) return ta("admin.sel.mins", { mins: r });
  const h = Math.floor(r / 60);
  const rest = r % 60;
  return rest
    ? ta("admin.sel.hoursMins", { hours: h, mins: rest })
    : ta("admin.sel.hours", { hours: h });
}

/** 3.25 → "3.3%"; null → "—". */
export const pctText = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `${Number.isInteger(n) ? n : n.toFixed(1)}%`;

/** "+919811223300" → "+91 98•••••300" (the full number only through a logged Reveal). */
export function maskPhone(p: string | null | undefined): string {
  if (!p) return "—";
  const m = /^\+91(\d{2})\d{5}(\d{3})$/.exec(p);
  return m ? `+91 ${m[1]}•••••${m[2]}` : "••••••";
}

/** Hours since an ISO time (for "waiting" and "overdue"). */
export const hoursSince = (iso: string, now = Date.now()) =>
  Math.max(0, (now - new Date(iso).getTime()) / 3_600_000);

/** "Waiting 5 h", "Waiting 3 days". */
export function waitingText(iso: string, now = Date.now()): string {
  const h = hoursSince(iso, now);
  if (h < 1) return ta("admin.sel.wait.minutes", { mins: Math.max(1, Math.round(h * 60)) });
  if (h < 48) return ta("admin.sel.wait.hours", { hours: Math.floor(h) });
  return ta("admin.sel.wait.days", { days: Math.floor(h / 24) });
}
