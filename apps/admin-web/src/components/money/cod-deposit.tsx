"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { HandCoins } from "@phosphor-icons/react";
import { buttonClass, cn, Field, inputClass } from "@toumun/ui-web";
import { FormDialog } from "@/components/inventory/form-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";
import { dateTime, money } from "@/lib/format";
import { signedMoney } from "./shared";

type Pending = Awaited<ReturnType<typeof clientApi.admin.money.codPending>>[number];

/** ₹ typed by a person ("1,250.50") → whole paise (0 allowed: nothing handed in), or null. */
function countedPaise(text: string): number | null {
  const clean = text.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const p = Math.round(Number(clean) * 100);
  return p <= 100_000_000 ? p : null;
}

/**
 * "Record hand-in" for one rider: tick the collections being handed in (all by default), type what was counted,
 * see the difference live. The API books the cash, any shortfall or excess, and lists a difference in Reconciliation.
 */
export function CodDepositButton({ riderId, riderName }: { riderId: string; riderName: string }) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Pending[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [amountErr, setAmountErr] = useState<string | null>(null);

  async function start() {
    setOpen(true);
    setItems(null);
    setError(null);
    setAmountErr(null);
    setCounted("");
    setNote("");
    try {
      const r = await clientApi.admin.money.codPending({ riderId });
      setItems(r);
      setPicked(new Set(r.map((x) => x.id)));
    } catch (e) {
      setItems([]);
      setError(errorMessage(e));
    }
  }

  const expected = (items ?? [])
    .filter((x) => picked.has(x.id))
    .reduce((t, x) => t + x.amountPaise, 0);
  const typed = counted.trim() ? countedPaise(counted) : null;
  const diff = typed === null ? null : typed - expected;
  const all = items !== null && items.length > 0 && picked.size === items.length;

  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant: "secondary", size: "sm" })}
        onClick={start}
      >
        <HandCoins size={16} aria-hidden />
        {ta("admin.money.cod.record")}
      </button>
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        wide
        title={ta("admin.money.cod.recordTitle", { rider: riderName })}
        description={ta("admin.money.cod.recordDesc")}
        submitLabel={ta("admin.money.cod.recordSave")}
        busy={busy}
        error={error}
        onSubmit={async () => {
          if (!items?.length) return;
          if (picked.size === 0) return setError(ta("admin.money.cod.recordPickOne"));
          const paise = countedPaise(counted);
          if (paise === null) return setAmountErr(ta("admin.money.cod.recordAmountInvalid"));
          setAmountErr(null);
          setBusy(true);
          setError(null);
          try {
            const d = await clientApi.admin.money.recordCodDeposit({
              riderId,
              collectionIds: [...picked],
              countedPaise: paise,
              note: note.trim() || undefined,
            });
            setOpen(false);
            toast(
              d.differencePaise === 0
                ? ta("admin.money.cod.recordDone", { ref: d.ref })
                : ta("admin.money.cod.recordDoneDiff", {
                    ref: d.ref,
                    amount: signedMoney(d.differencePaise),
                  }),
            );
            router.refresh();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        {items === null ? (
          <p className="text-body-sm text-ink-3" aria-live="polite">
            {ta("admin.money.cod.recordLoading")}
          </p>
        ) : items.length === 0 ? (
          <p className="text-body-sm text-ink-2">{ta("admin.money.cod.recordNone")}</p>
        ) : (
          <>
            <fieldset className="min-w-0">
              <legend className="mb-1.5 text-body-sm font-medium text-ink">
                {ta("admin.money.cod.recordOrders")}
              </legend>
              <div className="rounded-sm border border-line">
                <label className="bg-head flex min-h-11 cursor-pointer items-center gap-3 border-b border-line px-3 text-body-sm font-medium">
                  <input
                    type="checkbox"
                    className="size-4 accent-navy"
                    checked={all}
                    onChange={() => setPicked(all ? new Set() : new Set(items.map((x) => x.id)))}
                  />
                  {ta("admin.money.cod.recordAll", { count: items.length })}
                </label>
                <ul className="max-h-64 overflow-y-auto overscroll-contain">
                  {items.map((x) => (
                    <li key={x.id} className="border-b border-line/70 last:border-b-0">
                      <label className="hover:bg-row-hover flex min-h-12 cursor-pointer items-center gap-3 px-3 py-1.5 text-body-sm">
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 accent-navy"
                          checked={picked.has(x.id)}
                          onChange={() =>
                            setPicked((s) => {
                              const n = new Set(s);
                              if (n.has(x.id)) n.delete(x.id);
                              else n.add(x.id);
                              return n;
                            })
                          }
                        />
                        <span className="min-w-0 flex-1">
                          <span className="num block truncate font-medium text-ink">
                            {x.subOrderNo}
                          </span>
                          <span className="block truncate text-caption text-ink-3">
                            {ta("admin.money.cod.recordCollected", {
                              when: dateTime(x.collectedAt),
                            })}
                          </span>
                        </span>
                        <span className="num shrink-0 font-medium">{money(x.amountPaise)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <span className="text-body-sm font-medium text-ink">
                  {ta("admin.money.cod.recordExpected")}
                </span>
                <span
                  className="num flex min-h-11 items-center text-h3 font-semibold text-ink"
                  aria-live="polite"
                >
                  {money(expected)}
                </span>
              </div>
              <Field
                id={`${id}-c`}
                label={ta("admin.money.cod.recordCounted")}
                hint={ta("admin.money.cod.recordCountedHint")}
                error={amountErr}
              >
                <input
                  id={`${id}-c`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={counted}
                  onChange={(e) => setCounted(e.target.value)}
                  aria-invalid={amountErr ? true : undefined}
                  aria-describedby={amountErr ? `${id}-c-error` : `${id}-c-hint`}
                  className={cn(inputClass, "num")}
                />
              </Field>
            </div>
            {diff !== null ? (
              <p
                aria-live="polite"
                className={cn(
                  "rounded-sm px-3 py-2 text-body-sm font-medium",
                  diff === 0 ? "bg-success-subtle text-success" : "bg-warning-subtle text-warning",
                )}
              >
                {diff === 0
                  ? ta("admin.money.cod.recordExact")
                  : diff < 0
                    ? ta("admin.money.cod.recordShort", { amount: money(-diff) })
                    : ta("admin.money.cod.recordExtra", { amount: money(diff) })}
              </p>
            ) : null}
            <Field
              id={`${id}-n`}
              label={`${ta("admin.money.cod.recordNote")} ${ta("admin.common.optional")}`}
            >
              <input
                id={`${id}-n`}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={ta("admin.money.cod.recordNotePlaceholder")}
                className={inputClass}
              />
            </Field>
          </>
        )}
      </FormDialog>
    </>
  );
}
