"use client";

import { ta, type AdminKey } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowClockwise,
  DownloadSimple,
  PaperPlaneTilt,
  Play,
  Receipt,
} from "@phosphor-icons/react";
import type { SettlementProviderName } from "@toumun/contracts";
import { Button, buttonClass, cn, Field, inputClass } from "@toumun/ui-web";
import { ActionButton } from "@/components/action-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormDialog } from "@/components/inventory/form-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";

/**
 * Actions on payout runs and payouts (phase2plan.md 4.8). Each one asks first, keeps errors inside its dialog,
 * toasts the result and refreshes the page data. The API checks money.manage and audits every step.
 */

const PROVIDERS: SettlementProviderName[] = ["cashfree_payouts", "bank_file", "simulator"];

/** Preview → draft run: choose how the money is sent, then open the run to approve it. */
export function CreateRunButton({
  totalPaise,
  payableSellers,
  payoutsConnected,
  testMode,
}: {
  totalPaise: number;
  payableSellers: number;
  payoutsConnected: boolean;
  testMode: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const usable = (p: SettlementProviderName) =>
    p === "cashfree_payouts" ? payoutsConnected : p === "simulator" ? testMode : true;
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<SettlementProviderName>(
    payoutsConnected ? "cashfree_payouts" : "bank_file",
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nothing = payableSellers === 0 || totalPaise <= 0;

  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant: "primary" })}
        onClick={() => setOpen(true)}
      >
        <Play size={18} aria-hidden />
        {ta("admin.money.run.start")}
      </button>
      <FormDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
        }}
        title={ta("admin.money.run.startTitle")}
        description={
          nothing
            ? ta("admin.money.run.startNothing")
            : ta("admin.money.run.startDesc", { amount: money(totalPaise), count: payableSellers })
        }
        submitLabel={ta("admin.money.run.create")}
        busy={busy}
        error={error}
        onSubmit={async () => {
          if (nothing) return setError(ta("admin.money.run.startNothing"));
          setBusy(true);
          setError(null);
          try {
            const r = await clientApi.admin.money.createRun({
              provider,
              note: note.trim() || undefined,
            });
            setOpen(false);
            toast(ta("admin.money.run.created", { runNo: r.runNo }));
            router.push(`/money/payouts/runs/${r.id}`);
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-body-sm font-medium text-ink">
            {ta("admin.money.run.provider")}
          </legend>
          {PROVIDERS.map((p) => {
            const ok = usable(p);
            const hint =
              p === "cashfree_payouts" && !ok
                ? ta("admin.money.run.providerHint.cashfree_payoutsOff")
                : ta(`admin.money.run.providerHint.${p}` as AdminKey);
            if (p === "simulator" && !ok) return null;
            return (
              <label
                key={p}
                className={cn(
                  "grid min-h-11 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 rounded-sm border px-3 py-2.5 text-body-sm",
                  !ok ? "cursor-not-allowed border-line opacity-60" : "cursor-pointer",
                  ok && provider === p
                    ? "border-navy bg-navy-subtle"
                    : ok
                      ? "border-control hover:border-ink"
                      : "",
                )}
              >
                <input
                  type="radio"
                  name={`${id}-provider`}
                  value={p}
                  disabled={!ok}
                  checked={provider === p}
                  onChange={() => setProvider(p)}
                  aria-describedby={`${id}-${p}`}
                  className="mt-0.5 size-4 shrink-0 accent-navy"
                />
                <span className="min-w-0 font-medium text-ink">
                  {ta(`admin.money.provider.${p}` as AdminKey)}
                </span>
                <span id={`${id}-${p}`} className="col-start-2 text-caption text-ink-3">
                  {hint}
                </span>
              </label>
            );
          })}
        </fieldset>
        <Field
          id={`${id}-note`}
          label={`${ta("admin.money.run.note")} ${ta("admin.common.optional")}`}
        >
          <input
            id={`${id}-note`}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={ta("admin.money.run.notePlaceholder")}
            className={inputClass}
          />
        </Field>
      </FormDialog>
    </>
  );
}

export function ApproveRunButton({
  id,
  runNo,
  totalPaise,
  count,
  limitPaise,
}: {
  id: string;
  runNo: string;
  totalPaise: number;
  count: number;
  limitPaise: number;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.money.run.approve"),
        variant: "primary",
        icon: <PaperPlaneTilt size={18} aria-hidden />,
      }}
      title={ta("admin.money.run.approveTitle", { runNo })}
      body={ta("admin.money.run.approveBody", {
        amount: money(totalPaise),
        count,
        limit: money(limitPaise),
      })}
      confirmLabel={ta("admin.money.run.approve")}
      reason="required"
      reasonLabel={ta("admin.money.run.approveReason")}
      refresh={false}
      onConfirm={async (reason) => {
        const r = await clientApi.admin.money.approveRun({ id, reason: reason ?? "" });
        toast(
          r.status === "pending_approval"
            ? ta("admin.money.run.sentForApproval")
            : r.status === "completed"
              ? ta("admin.money.run.approved")
              : r.sent
                ? ta("admin.money.run.sent", r.sent)
                : ta("admin.money.run.approvedProcessing"),
        );
        router.refresh();
      }}
    />
  );
}

/** Approved run: send it. Processing run: check transfers. Failed run: retry what failed. */
export function SendRunButton({
  id,
  runNo,
  mode,
}: {
  id: string;
  runNo: string;
  mode: "send" | "check" | "retry";
}) {
  const router = useRouter();
  const label =
    mode === "send"
      ? ta("admin.money.run.send")
      : mode === "check"
        ? ta("admin.money.run.check")
        : ta("admin.money.run.retryFailed");
  return (
    <ConfirmDialog
      trigger={{
        label,
        variant: "primary",
        icon:
          mode === "send" ? (
            <PaperPlaneTilt size={18} aria-hidden />
          ) : (
            <ArrowClockwise size={18} aria-hidden />
          ),
      }}
      title={ta("admin.money.run.sendTitle", { runNo })}
      body={ta("admin.money.run.sendBody")}
      confirmLabel={label}
      refresh={false}
      onConfirm={async () => {
        const r = await clientApi.admin.money.sendRun({ id });
        toast(ta("admin.money.run.sent", r));
        router.refresh();
      }}
    />
  );
}

export function CancelRunButton({ id, runNo }: { id: string; runNo: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.money.run.cancel"), variant: "secondary" }}
      title={ta("admin.money.run.cancelTitle", { runNo })}
      body={ta("admin.money.run.cancelBody")}
      confirmLabel={ta("admin.money.run.cancel")}
      destructive
      typed={runNo}
      reason="required"
      done={ta("admin.money.run.cancelled")}
      onConfirm={(reason) => clientApi.admin.money.cancelRun({ id, reason: reason ?? "" })}
    />
  );
}

/** The bank's bulk-upload CSV, saved straight to the computer. */
export function BankFileButton({ id, primary = true }: { id: string; primary?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant={primary ? "primary" : "secondary"}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const f = await clientApi.admin.money.bankFile({ id });
          const url = URL.createObjectURL(new Blob([f.csv], { type: "text/csv;charset=utf-8" }));
          const a = document.createElement("a");
          a.href = url;
          a.download = f.fileName;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          toast(ta("admin.money.run.bankFileDone"));
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <DownloadSimple size={18} aria-hidden />
      {ta("admin.money.run.bankFile")}
    </Button>
  );
}

const UTR = /^[A-Za-z0-9]{6,30}$/;

export function RecordUtrButton({
  payoutId,
  shop,
  amountPaise,
  size = "sm",
  variant = "secondary",
}: {
  payoutId: string;
  shop: string;
  amountPaise: number;
  size?: "sm" | "md";
  variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [utr, setUtr] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant, size })}
        onClick={() => setOpen(true)}
      >
        <Receipt size={size === "sm" ? 16 : 18} aria-hidden />
        {ta("admin.money.payout.utr")}
      </button>
      <FormDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
          setFieldError(null);
        }}
        title={ta("admin.money.payout.utrTitle")}
        description={ta("admin.money.payout.utrDesc", { amount: money(amountPaise), shop })}
        submitLabel={ta("admin.money.payout.utrSave")}
        busy={busy}
        error={error}
        onSubmit={async () => {
          const v = utr.trim();
          if (!UTR.test(v)) return setFieldError(ta("admin.money.payout.utrInvalid"));
          setFieldError(null);
          setBusy(true);
          setError(null);
          try {
            await clientApi.admin.money.recordUtr({ payoutId, utr: v });
            setOpen(false);
            setUtr("");
            toast(ta("admin.money.payout.utrDone"));
            router.refresh();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field
          id={`${id}-utr`}
          label={ta("admin.money.payout.utrLabel")}
          hint={ta("admin.money.payout.utrHint")}
          error={fieldError}
        >
          <input
            id={`${id}-utr`}
            autoComplete="off"
            spellCheck={false}
            maxLength={30}
            value={utr}
            onChange={(e) => setUtr(e.target.value.toUpperCase())}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? `${id}-utr-error` : `${id}-utr-hint`}
            className={cn(inputClass, "num uppercase")}
          />
        </Field>
      </FormDialog>
    </>
  );
}

export function FailPayoutButton({
  payoutId,
  size = "sm",
}: {
  payoutId: string;
  size?: "sm" | "md";
}) {
  return (
    <ActionButton
      label={ta("admin.money.payout.fail")}
      size={size}
      title={ta("admin.money.payout.failTitle")}
      body={ta("admin.money.payout.failBody")}
      confirmLabel={ta("admin.money.payout.fail")}
      reason="required"
      destructive
      done={ta("admin.money.payout.failDone")}
      run={(reason) => clientApi.admin.money.failPayout({ payoutId, reason: reason ?? "" })}
    />
  );
}

export function RetryPayoutButton({
  payoutId,
  size = "sm",
}: {
  payoutId: string;
  size?: "sm" | "md";
}) {
  return (
    <ActionButton
      label={ta("admin.money.payout.retry")}
      size={size}
      title={ta("admin.money.payout.retryTitle")}
      body={ta("admin.money.payout.retryBody")}
      confirmLabel={ta("admin.money.payout.retry")}
      done={ta("admin.money.payout.retryDone")}
      run={() => clientApi.admin.money.retryPayout({ payoutId })}
    />
  );
}

export function ReleasePayoutButton({
  payoutId,
  size = "sm",
}: {
  payoutId: string;
  size?: "sm" | "md";
}) {
  return (
    <ActionButton
      label={ta("admin.money.payout.release")}
      size={size}
      title={ta("admin.money.payout.releaseTitle")}
      body={ta("admin.money.payout.releaseBody")}
      confirmLabel={ta("admin.money.payout.release")}
      reason="required"
      done={ta("admin.money.payout.releaseDone")}
      run={(reason) => clientApi.admin.money.releasePayout({ payoutId, reason: reason ?? "" })}
    />
  );
}

/**
 * The actions one payout allows right now: bank reference for sending/failed payouts, mark failed while it is
 * being sent, retry (not for bank files) or move back to Upcoming once failed.
 */
export function PayoutRowActions({
  payoutId,
  status,
  provider,
  shop,
  netPaise,
  size = "sm",
}: {
  payoutId: string;
  status: string;
  provider: SettlementProviderName | null;
  shop: string;
  netPaise: number;
  size?: "sm" | "md";
}) {
  const canUtr = status === "processing" || status === "failed";
  if (!canUtr) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label={ta("admin.money.payout.actionsFor", { shop })}
    >
      <RecordUtrButton payoutId={payoutId} shop={shop} amountPaise={netPaise} size={size} />
      {status === "processing" ? <FailPayoutButton payoutId={payoutId} size={size} /> : null}
      {status === "failed" && provider !== "bank_file" ? (
        <RetryPayoutButton payoutId={payoutId} size={size} />
      ) : null}
      {status === "failed" ? <ReleasePayoutButton payoutId={payoutId} size={size} /> : null}
    </div>
  );
}
