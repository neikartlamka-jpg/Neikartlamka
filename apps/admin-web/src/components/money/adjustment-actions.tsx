"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "@phosphor-icons/react";
import { buttonClass, cn, Field, inputClass } from "@toumun/ui-web";
import { ActionButton } from "@/components/action-dialog";
import { FormDialog } from "@/components/inventory/form-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";
import { SellerPicker, type SellerOption } from "./seller-picker";

/** ₹ typed by a person ("1,250.50") → whole paise, or null when it isn't a sane amount. */
export function rupeesToPaise(text: string): number | null {
  const clean = text.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const paise = Math.round(Number(clean) * 100);
  return paise >= 100 && paise <= 10_000_000 ? paise : null;
}

/** New manual adjustment: shop, credit or debit, amount, reason → a request for a second person. */
export function NewAdjustmentButton({
  seller,
  variant = "primary",
}: {
  seller?: SellerOption;
  variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<SellerOption | null>(seller ?? null);
  const [direction, setDirection] = useState<"credit" | "debit">("credit");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ seller?: string; amount?: string }>({});
  // One key per filled-in form: a double click or a retry after a dropped connection posts the adjustment once.
  const requestKey = useRef<string>(crypto.randomUUID());

  const reset = () => {
    setAmount("");
    setReason("");
    setDirection("credit");
    if (!seller) setPick(null);
  };

  return (
    <>
      <button type="button" className={buttonClass({ variant })} onClick={() => setOpen(true)}>
        <Plus size={18} aria-hidden />
        {ta("admin.money.adj.new")}
      </button>
      <FormDialog
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
          setFieldErr({});
        }}
        title={ta("admin.money.adj.newTitle")}
        description={ta("admin.money.adj.newDesc")}
        submitLabel={ta("admin.money.adj.save")}
        busy={busy}
        error={error}
        onSubmit={async () => {
          const paise = rupeesToPaise(amount);
          const errs = {
            seller: pick ? undefined : ta("admin.money.common.sellerRequired"),
            amount: paise === null ? ta("admin.money.common.amountInvalid") : undefined,
          };
          setFieldErr(errs);
          if (errs.seller || errs.amount) return;
          if (reason.trim().length < 3) return setError(ta("admin.common.reasonTooShort"));
          setBusy(true);
          setError(null);
          try {
            const r = await clientApi.admin.money.requestAdjustment({
              sellerId: pick!.id,
              direction,
              amountPaise: paise!,
              reason: reason.trim(),
              idempotencyKey: requestKey.current,
            });
            requestKey.current = crypto.randomUUID();
            setOpen(false);
            reset();
            toast(
              r.status === "posted"
                ? ta("admin.money.adj.posted")
                : ta("admin.money.adj.requested"),
            );
            router.refresh();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {seller ? (
          <p className="text-body-sm font-medium text-ink">{seller.name}</p>
        ) : (
          <SellerPicker value={pick} onChange={(v) => setPick(v)} error={fieldErr.seller} />
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-body-sm font-medium text-ink">
            {ta("admin.money.adj.direction")}
          </legend>
          {(["credit", "debit"] as const).map((d) => (
            <label
              key={d}
              className={cn(
                "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2 text-body-sm",
                direction === d ? "border-navy bg-navy-subtle" : "border-control hover:border-ink",
              )}
            >
              <input
                type="radio"
                name={`${id}-dir`}
                value={d}
                checked={direction === d}
                onChange={() => setDirection(d)}
                className="size-4 accent-navy"
              />
              {ta(`admin.money.direction.${d}`)}
            </label>
          ))}
        </fieldset>
        <Field id={`${id}-a`} label={ta("admin.money.common.rupees")} error={fieldErr.amount}>
          <input
            id={`${id}-a`}
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={fieldErr.amount ? true : undefined}
            aria-describedby={fieldErr.amount ? `${id}-a-error` : undefined}
            placeholder="250.00"
            className={cn(inputClass, "num max-w-48")}
          />
        </Field>
        <Field
          id={`${id}-r`}
          label={ta("admin.money.common.reason")}
          hint={ta("admin.money.common.reasonHint")}
        >
          <textarea
            id={`${id}-r`}
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={ta("admin.money.adj.reasonPlaceholder")}
            aria-describedby={`${id}-r-hint`}
            className="w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink"
          />
        </Field>
      </FormDialog>
    </>
  );
}

export function ReverseAdjustmentButton({ entryId }: { entryId: string }) {
  return (
    <ActionButton
      label={ta("admin.money.adj.reverse")}
      size="sm"
      title={ta("admin.money.adj.reverseTitle")}
      body={ta("admin.money.adj.reverseBody")}
      confirmLabel={ta("admin.money.adj.reverse")}
      reason="required"
      destructive
      done={ta("admin.money.adj.reverseDone")}
      run={(reason) => clientApi.admin.money.reverseAdjustment({ entryId, reason: reason ?? "", idempotencyKey: crypto.randomUUID() })}
    />
  );
}
