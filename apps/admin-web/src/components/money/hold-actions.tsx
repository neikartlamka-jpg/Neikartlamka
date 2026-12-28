"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { LockSimple } from "@phosphor-icons/react";
import { buttonClass, Field, type ButtonVariant } from "@toumun/ui-web";
import { ActionButton } from "@/components/action-dialog";
import { FormDialog } from "@/components/inventory/form-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";
import { SellerPicker, type SellerOption } from "./seller-picker";

/**
 * "Hold money": a whole shop (pick it, or pass `seller`) or one order (`sellerOrderId`). Reason required; the API
 * takes the money out of a draft or waiting run and audits it.
 */
export function HoldButton({
  seller,
  sellerOrderId,
  orderNo,
  variant = "secondary",
  size = "md",
  label = ta("admin.money.holds.new"),
}: {
  seller?: SellerOption;
  sellerOrderId?: string;
  orderNo?: string;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  label?: string;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<SellerOption | null>(seller ?? null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sellerError, setSellerError] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant, size })}
        onClick={() => setOpen(true)}
      >
        <LockSimple size={size === "sm" ? 16 : 18} aria-hidden />
        {label}
      </button>
      <FormDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
          setSellerError(null);
        }}
        title={
          sellerOrderId ? ta("admin.money.holds.newOrderTitle") : ta("admin.money.holds.newTitle")
        }
        description={ta("admin.money.holds.newDesc")}
        submitLabel={ta("admin.money.holds.save")}
        busy={busy}
        error={error}
        onSubmit={async () => {
          if (!pick) return setSellerError(ta("admin.money.common.sellerRequired"));
          if (reason.trim().length < 3) return setError(ta("admin.common.reasonTooShort"));
          setBusy(true);
          setError(null);
          try {
            await clientApi.admin.money.createHold({
              sellerId: pick.id,
              sellerOrderId,
              reason: reason.trim(),
            });
            setOpen(false);
            setReason("");
            if (!seller) setPick(null);
            toast(ta("admin.money.holds.done"));
            router.refresh();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {seller ? (
          <p className="text-body-sm text-ink">
            <span className="font-medium">{seller.name}</span>
            {orderNo ? (
              <span className="text-ink-2">
                {" "}
                · {ta("admin.money.holds.scope.order", { orderNo })}
              </span>
            ) : null}
          </p>
        ) : (
          <SellerPicker
            value={pick}
            onChange={(v) => {
              setPick(v);
              setSellerError(null);
            }}
            error={sellerError}
          />
        )}
        <Field
          id={`${id}-r`}
          label={ta("admin.money.common.reason")}
          hint={ta("admin.money.common.reasonHint")}
        >
          <textarea
            id={`${id}-r`}
            rows={3}
            maxLength={500}
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={ta("admin.money.holds.reasonPlaceholder")}
            aria-describedby={`${id}-r-hint`}
            className="w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink"
          />
        </Field>
      </FormDialog>
    </>
  );
}

export function ReleaseHoldButton({ id, size = "sm" }: { id: string; size?: "sm" | "md" }) {
  return (
    <ActionButton
      label={ta("admin.money.holds.release")}
      size={size}
      title={ta("admin.money.holds.releaseTitle")}
      body={ta("admin.money.holds.releaseBody")}
      confirmLabel={ta("admin.money.holds.release")}
      reason="required"
      reasonLabel={ta("admin.money.holds.releaseNote")}
      done={ta("admin.money.holds.releaseDone")}
      run={(note) => clientApi.admin.money.releaseHold({ id, note: note ?? "" })}
    />
  );
}
