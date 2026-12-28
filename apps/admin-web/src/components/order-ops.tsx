"use client";

/**
 * What staff do to an order from its page (phase2plan.md 4.4): refund (everything left, an amount, or chosen items),
 * cancel the whole order or one shop's part, mark a parcel delivered without the customer's code (exceptional, with
 * evidence), and send the latest update again. Every action goes through admin.orderActions, which checks the
 * permission, runs the shared order state machine and writes the audit log. A refund above the owner's limit is
 * never sent by one person: it waits for a second person with refund approval.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUUpLeft,
  CheckCircle,
  Info,
  PaperPlaneTilt,
  ShieldCheck,
  XCircle,
} from "@phosphor-icons/react";
import type { AdminRefundResult, RefundOptions } from "@toumun/contracts";
import { Button, buttonClass, cn, inputClass, type ButtonVariant } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";
import { money } from "@/lib/format";
import { rich } from "@/lib/rich";
import { toast } from "./toast";

const area =
  "w-full rounded-sm border border-control bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-3 hover:border-ink";
const label = "text-body-sm font-medium text-ink";
const hint = "mt-1 text-caption text-ink-3";

/** The dialog every action here uses: a centred card on larger screens, a bottom sheet on phones. */
function Sheet({
  dialogRef,
  titleId,
  title,
  body,
  children,
  onClose,
  wide,
}: {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  titleId: string;
  title: ReactNode;
  body?: ReactNode;
  children: ReactNode;
  onClose?: () => void;
  wide?: boolean;
}) {
  useBackdropClose(dialogRef);
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      data-sheet="bottom"
      onClose={onClose}
      className={cn(
        "m-auto max-h-[min(92dvh,48rem)] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none",
        wide ? "max-w-xl" : "max-w-md",
      )}
    >
      <div className="px-5 pt-5">
        <h2 id={titleId} className="text-h3 font-semibold text-balance">
          {title}
        </h2>
        {body ? <div className="mt-1.5 text-body-sm text-ink-2">{body}</div> : null}
      </div>
      {children}
    </dialog>
  );
}

function Footer({
  onBack,
  busy,
  submit,
  variant = "primary",
  disabled,
}: {
  onBack: () => void;
  busy: boolean;
  submit: string;
  variant?: ButtonVariant;
  disabled?: boolean;
}) {
  return (
    <div className="bg-head sticky bottom-0 mt-5 flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
      <Button variant="ghost" onClick={onBack}>
        {ta("admin.common.goBack")}
      </Button>
      <Button type="submit" variant={variant} loading={busy} disabled={disabled}>
        {submit}
      </Button>
    </div>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
      {children}
    </p>
  );
}

function Trigger({
  onClick,
  children,
  variant = "secondary",
  size = "md",
  className,
}: {
  onClick: () => void;
  children: ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className={buttonClass({ variant, size, className })}
    >
      {children}
    </button>
  );
}

// Refund ------------------------------------------------------------------------------------------------------------

export interface RefundPart {
  sellerOrderId: string;
  subOrderNo: string;
  storeName: string;
}

type Kind = "full" | "amount" | "items";

const rupeesToPaise = (v: string): number | null => {
  const s = v.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
};

/** Says what happened to a refund in one line. */
export function refundDoneText(r: AdminRefundResult): string {
  const amount = money(r.amountPaise);
  if (r.status === "awaiting_approval") return ta("admin.orders.refund.doneAwaiting", { amount });
  if (r.status === "processed") return ta("admin.orders.refund.doneManual", { amount });
  return ta("admin.orders.refund.doneSent", { amount });
}

/**
 * The refund form: pick the shop's part (when there is more than one), then everything left, an amount, or chosen
 * items. Used in the order page's dialog and on /refunds/new.
 */
export function RefundForm({
  parts,
  initialPart,
  onDone,
  onBack,
  footerClassName,
}: {
  parts: RefundPart[];
  initialPart?: string;
  onDone: (r: AdminRefundResult) => void;
  onBack?: () => void;
  footerClassName?: string;
}) {
  const id = useId();
  const [part, setPart] = useState(initialPart ?? parts[0]?.sellerOrderId ?? "");
  // What can be refunded, per part (kept by part so switching parts never shows the previous one's numbers).
  const [loaded, setLoaded] = useState<{ part: string; opts?: RefundOptions; error?: string } | null>(null);
  const opts = loaded?.part === part ? (loaded.opts ?? null) : null;
  const loadError = loaded?.part === part ? (loaded.error ?? null) : null;
  const [kind, setKind] = useState<Kind>("full");
  const [amount, setAmount] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!part) return;
    let live = true;
    clientApi.admin.orderActions
      .refundOptions({ sellerOrderId: part })
      .then((o) => live && setLoaded({ part, opts: o }))
      .catch(
        (e) => live && setLoaded({ part, error: errorMessage(e, ta("admin.orders.refund.loadFailed")) }),
      );
    return () => {
      live = false;
    };
  }, [part]);

  const paise = useMemo(() => {
    if (!opts) return 0;
    if (kind === "full") return opts.refundablePaise;
    if (kind === "amount") return rupeesToPaise(amount) ?? 0;
    return Math.min(
      opts.refundablePaise,
      opts.items.reduce((n, it) => n + it.unitPaidPaise * (qty[it.orderItemId] ?? 0), 0),
    );
  }, [opts, kind, amount, qty]);
  // Same rule as the server: earlier staff refunds on this part count towards the limit.
  const overLimit = Boolean(opts && opts.staffRefundedPaise + paise > opts.selfLimitPaise);
  const needsRef = Boolean(opts?.manual && !overLimit);

  async function submit() {
    if (!opts) return;
    setError(null);
    if (paise < 100) return setError(ta("admin.orders.refund.errAmount"));
    if (paise > opts.refundablePaise)
      return setError(ta("admin.orders.refund.errTooMuch", { amount: money(opts.refundablePaise) }));
    if (reason.trim().length < 3) return setError(ta("admin.common.reasonTooShort"));
    if (needsRef && ref.trim().length < 4) return setError(ta("admin.orders.refund.errRef"));
    setBusy(true);
    try {
      const r = await clientApi.admin.orderActions.refund({
        sellerOrderId: opts.sellerOrderId,
        kind,
        amountPaise: kind === "amount" ? paise : undefined,
        items:
          kind === "items"
            ? Object.entries(qty)
                .filter(([, n]) => n > 0)
                .map(([orderItemId, n]) => ({ orderItemId, qty: n }))
            : undefined,
        reason: reason.trim(),
        transferRef: needsRef ? ref.trim() : undefined,
      });
      setReason("");
      setRef("");
      setAmount("");
      onDone(r);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const submitLabel = !opts
    ? ta("admin.orders.refund.submit")
    : overLimit
      ? ta("admin.orders.refund.askApproval", { amount: money(paise) })
      : opts.manual
        ? ta("admin.orders.refund.recordManual", { amount: money(paise) })
        : ta("admin.orders.refund.send", { amount: money(paise) });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-4 px-5 pt-4">
        {parts.length > 1 ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-part`} className={label}>
              {ta("admin.orders.refund.part")}
            </label>
            <select
              id={`${id}-part`}
              value={part}
              onChange={(e) => {
                setPart(e.target.value);
                setQty({});
                setError(null);
              }}
              className={inputClass}
            >
              {parts.map((p) => (
                <option key={p.sellerOrderId} value={p.sellerOrderId}>
                  {p.subOrderNo} · {p.storeName}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {loadError ? <Alert>{loadError}</Alert> : null}
        {!opts && !loadError ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            <span className="h-14 animate-pulse rounded-sm bg-sunken" />
            <span className="h-24 animate-pulse rounded-sm bg-sunken" />
            <span className="sr-only">{ta("admin.common.loading")}</span>
          </div>
        ) : null}

        {opts ? (
          <>
            <dl className="num grid grid-cols-3 gap-2 rounded-sm bg-canvas px-3 py-2.5 text-caption">
              <div>
                <dt className="text-ink-3">{ta("admin.orders.refund.paid")}</dt>
                <dd className="text-body-sm font-medium text-ink">{money(opts.paidPaise)}</dd>
              </div>
              <div>
                <dt className="text-ink-3">{ta("admin.orders.refund.already")}</dt>
                <dd className="text-body-sm font-medium text-ink">{money(opts.refundedPaise)}</dd>
              </div>
              <div>
                <dt className="text-ink-3">{ta("admin.orders.refund.left")}</dt>
                <dd className="text-body-sm font-semibold text-ink">{money(opts.refundablePaise)}</dd>
              </div>
            </dl>

            {opts.blocked ? (
              <p className="flex items-start gap-2 rounded-sm bg-warning-subtle px-3 py-2 text-body-sm text-ink">
                <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
                {opts.blocked}
              </p>
            ) : (
              <>
                <fieldset className="flex flex-col gap-2">
                  <legend className={cn(label, "mb-1.5")}>{ta("admin.orders.refund.how")}</legend>
                  {(
                    [
                      ["full", ta("admin.orders.refund.kindFull", { amount: money(opts.refundablePaise) })],
                      ["amount", ta("admin.orders.refund.kindAmount")],
                      ["items", ta("admin.orders.refund.kindItems")],
                    ] as const
                  ).map(([k, text]) => (
                    <label
                      key={k}
                      className={cn(
                        "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2 text-body-sm",
                        kind === k ? "border-navy bg-navy-subtle/40" : "border-line hover:border-control",
                      )}
                    >
                      <input
                        type="radio"
                        name={`${id}-kind`}
                        value={k}
                        checked={kind === k}
                        onChange={() => setKind(k)}
                        className="size-4 accent-navy"
                      />
                      {text}
                    </label>
                  ))}
                </fieldset>

                {kind === "amount" ? (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`${id}-amt`} className={label}>
                      {ta("admin.orders.refund.amount")}
                    </label>
                    <div className="relative">
                      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-3">
                        ₹
                      </span>
                      <input
                        id={`${id}-amt`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        aria-describedby={`${id}-amt-h`}
                        className={cn(inputClass, "num pl-7")}
                      />
                    </div>
                    <p id={`${id}-amt-h`} className={hint}>
                      {ta("admin.orders.refund.amountHint", { amount: money(opts.refundablePaise) })}
                    </p>
                  </div>
                ) : null}

                {kind === "items" ? (
                  <fieldset className="flex flex-col gap-2">
                    <legend className={cn(label, "mb-1.5")}>{ta("admin.orders.refund.items")}</legend>
                    {opts.items.map((it) => (
                      <div
                        key={it.orderItemId}
                        className="flex items-center gap-3 rounded-sm border border-line px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-body-sm font-medium">{it.title}</p>
                          <p className="num text-caption text-ink-3">
                            {it.variantLabel ? `${it.variantLabel} · ` : ""}
                            {ta("admin.orders.refund.eachPaid", { amount: money(it.unitPaidPaise), qty: it.qty })}
                          </p>
                        </div>
                        <label className="sr-only" htmlFor={`${id}-q-${it.orderItemId}`}>
                          {ta("admin.orders.refund.qtyFor", { item: it.title })}
                        </label>
                        <select
                          id={`${id}-q-${it.orderItemId}`}
                          value={qty[it.orderItemId] ?? 0}
                          onChange={(e) => setQty((q) => ({ ...q, [it.orderItemId]: Number(e.target.value) }))}
                          className="num h-11 w-20 shrink-0 rounded-sm border border-control bg-surface px-2 text-body hover:border-ink"
                        >
                          {Array.from({ length: Math.min(it.qty, 50) + 1 }, (_, n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </fieldset>
                ) : null}

                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-r`} className={label}>
                    {ta("admin.common.reason")}
                  </label>
                  <textarea
                    id={`${id}-r`}
                    rows={2}
                    maxLength={500}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={ta("admin.orders.refund.reasonPlaceholder")}
                    aria-describedby={`${id}-r-h`}
                    className={area}
                  />
                  <p id={`${id}-r-h`} className={hint}>
                    {ta("admin.orders.refund.reasonHint")}
                  </p>
                </div>

                {needsRef ? (
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`${id}-ref`} className={label}>
                      {ta("admin.refunds.decision.upiRef")}
                    </label>
                    <input
                      id={`${id}-ref`}
                      autoComplete="off"
                      value={ref}
                      onChange={(e) => setRef(e.target.value)}
                      placeholder={ta("admin.refunds.decision.upiRefPlaceholder")}
                      aria-describedby={`${id}-ref-h`}
                      className={cn(inputClass, "num")}
                    />
                    <p id={`${id}-ref-h`} className={hint}>
                      {ta("admin.orders.refund.codHint")}
                    </p>
                  </div>
                ) : null}

                <p
                  className={cn(
                    "flex items-start gap-2 rounded-sm px-3 py-2 text-body-sm",
                    overLimit ? "bg-warning-subtle text-ink" : "bg-canvas text-ink-2",
                  )}
                  aria-live="polite"
                >
                  {overLimit ? (
                    <ShieldCheck size={16} aria-hidden className="mt-0.5 shrink-0 text-warning" />
                  ) : (
                    <Info size={16} aria-hidden className="mt-0.5 shrink-0 text-ink-3" />
                  )}
                  <span>
                    {overLimit
                      ? ta("admin.orders.refund.overLimit", { limit: money(opts.selfLimitPaise) })
                      : opts.manual
                        ? ta("admin.orders.refund.manualNote")
                        : ta("admin.orders.refund.onlineNote")}
                  </span>
                </p>
              </>
            )}
            {error ? <Alert>{error}</Alert> : null}
          </>
        ) : null}
      </div>
      <div
        className={cn(
          "bg-head sticky bottom-0 mt-5 flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end",
          footerClassName,
        )}
      >
        {onBack ? (
          <Button variant="ghost" onClick={onBack}>
            {ta("admin.common.goBack")}
          </Button>
        ) : null}
        <Button type="submit" loading={busy} disabled={!opts || Boolean(opts.blocked) || paise < 100}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** "Refund" on the order page: the refund form in a dialog. */
export function RefundButton({
  parts,
  initialPart,
  variant = "secondary",
  size = "md",
  label: text,
}: {
  parts: RefundPart[];
  initialPart?: string;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  label?: string;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Trigger
        variant={variant}
        size={size}
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        <ArrowUUpLeft size={size === "sm" ? 16 : 18} aria-hidden />
        {text ?? ta("admin.orders.refund.button")}
      </Trigger>
      <Sheet
        dialogRef={ref}
        titleId={`${id}-t`}
        title={ta("admin.orders.refund.title")}
        body={ta("admin.orders.refund.body")}
        onClose={() => setOpen(false)}
        wide
      >
        {open ? (
          <RefundForm
            parts={parts}
            initialPart={initialPart}
            onBack={() => ref.current?.close()}
            onDone={(r) => {
              ref.current?.close();
              toast(refundDoneText(r));
              router.refresh();
            }}
          />
        ) : null}
      </Sheet>
    </>
  );
}

// Cancel ------------------------------------------------------------------------------------------------------------

export interface CancelPart {
  sellerOrderId: string;
  subOrderNo: string;
  storeName: string;
  canCancel: boolean;
}

/** Cancel the whole order or chosen shops' parts. Reason required; staff type the order number to confirm. */
export function CancelOrderButton({
  orderId,
  orderNo,
  parts,
  only,
  size = "md",
}: {
  orderId: string;
  orderNo: string;
  parts: CancelPart[];
  /** Open on one part (from the part's own menu). */
  only?: string;
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = parts.filter((p) => p.canCancel);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(only ? [only] : open.map((p) => p.sellerOrderId)));
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open.length) return null;
  const word = only ? (parts.find((p) => p.sellerOrderId === only)?.subOrderNo ?? orderNo) : orderNo;
  const whole = chosen.size === open.length;

  async function submit() {
    setError(null);
    if (!chosen.size) return setError(ta("admin.orders.cancel.errPick"));
    if (reason.trim().length < 3) return setError(ta("admin.common.reasonTooShort"));
    if (typed.trim() !== word) return setError(ta("admin.confirm.typeMismatch", { word }));
    setBusy(true);
    try {
      const r = await clientApi.admin.orderActions.cancel({
        orderId,
        sellerOrderIds: whole && !only ? undefined : [...chosen],
        reason: reason.trim(),
      });
      ref.current?.close();
      if (r.cancelled.length)
        toast(ta("admin.orders.cancel.done", { count: r.cancelled.length }));
      if (r.skipped.length)
        toast(
          ta("admin.orders.cancel.skipped", {
            list: r.skipped.map((s) => `${s.subOrderNo}: ${s.why}`).join("; "),
          }),
          "error",
          { ms: 9000 },
        );
      if (r.refundsAwaitingApproval)
        toast(ta("admin.orders.cancel.refundsWaiting", { count: r.refundsAwaitingApproval }), "success", { ms: 8000 });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Trigger
        size={size}
        variant="ghost"
        className="text-danger hover:bg-danger-subtle"
        onClick={() => ref.current?.showModal()}
      >
        <XCircle size={size === "sm" ? 16 : 18} aria-hidden />
        {only ? ta("admin.orders.cancel.partButton") : ta("admin.orders.cancel.button")}
      </Trigger>
      <Sheet
        dialogRef={ref}
        titleId={`${id}-t`}
        title={only ? ta("admin.orders.cancel.partTitle", { subOrderNo: word }) : ta("admin.orders.cancel.title", { orderNo })}
        body={ta("admin.orders.cancel.body")}
        onClose={() => {
          setError(null);
          setTyped("");
        }}
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-4 px-5 pt-4">
            {!only && open.length > 1 ? (
              <fieldset className="flex flex-col gap-2">
                <legend className={cn(label, "mb-1.5")}>{ta("admin.orders.cancel.which")}</legend>
                {open.map((p) => (
                  <label
                    key={p.sellerOrderId}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border border-line px-3 py-2 text-body-sm hover:border-control"
                  >
                    <input
                      type="checkbox"
                      checked={chosen.has(p.sellerOrderId)}
                      onChange={(e) =>
                        setChosen((s) => {
                          const n = new Set(s);
                          if (e.target.checked) n.add(p.sellerOrderId);
                          else n.delete(p.sellerOrderId);
                          return n;
                        })
                      }
                      className="size-4 accent-navy"
                    />
                    <span className="min-w-0">
                      <span className="num font-medium">{p.subOrderNo}</span>{" "}
                      <span className="text-ink-2">{p.storeName}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-r`} className={label}>
                {ta("admin.common.reason")}
              </label>
              <textarea
                id={`${id}-r`}
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={ta("admin.orders.transition.cancelPlaceholder")}
                aria-describedby={`${id}-r-h`}
                className={area}
              />
              <p id={`${id}-r-h`} className={hint}>
                {ta("admin.orders.cancel.reasonHint")}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-c`} className={label}>
                {rich(ta("admin.confirm.typeToConfirm"), {
                  word: (
                    <span className="font-mono rounded-xs bg-sunken px-1.5 py-0.5 text-body-sm break-all text-ink">
                      {word}
                    </span>
                  ),
                })}
              </label>
              <input
                id={`${id}-c`}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={cn(inputClass, "num")}
              />
            </div>
            <p className="text-body-sm font-medium text-danger">{ta("admin.confirm.cannotUndo")}</p>
            {error ? <Alert>{error}</Alert> : null}
          </div>
          <Footer
            onBack={() => ref.current?.close()}
            busy={busy}
            variant="danger"
            disabled={typed.trim() !== word}
            submit={
              only || chosen.size === 1
                ? ta("admin.orders.cancel.confirmOne")
                : whole
                  ? ta("admin.orders.cancel.confirmAll")
                  : ta("admin.orders.cancel.confirmSome", { count: chosen.size })
            }
          />
        </form>
      </Sheet>
    </>
  );
}

// Mark delivered ----------------------------------------------------------------------------------------------------

/** Exceptional: the rider couldn't check the customer's code. Evidence and reason are stored; typed confirmation. */
export function MarkDeliveredButton({
  sellerOrderId,
  subOrderNo,
  cod,
}: {
  sellerOrderId: string;
  subOrderNo: string;
  cod: boolean;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [cash, setCash] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (reason.trim().length < 3) return setError(ta("admin.common.reasonTooShort"));
    if (evidence.trim().length < 10) return setError(ta("admin.orders.delivered.errEvidence"));
    if (cod && !cash) return setError(ta("admin.orders.delivered.errCash"));
    if (typed.trim() !== subOrderNo) return setError(ta("admin.confirm.typeMismatch", { word: subOrderNo }));
    setBusy(true);
    try {
      await clientApi.admin.orderActions.markDelivered({
        sellerOrderId,
        reason: reason.trim(),
        evidence: evidence.trim(),
        cashCollected: cod ? cash : false,
      });
      ref.current?.close();
      toast(ta("admin.orders.delivered.done", { subOrderNo }));
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Trigger size="sm" onClick={() => ref.current?.showModal()}>
        <CheckCircle size={16} aria-hidden />
        {ta("admin.orders.delivered.button")}
      </Trigger>
      <Sheet
        dialogRef={ref}
        titleId={`${id}-t`}
        title={ta("admin.orders.delivered.title", { subOrderNo })}
        body={ta("admin.orders.delivered.body")}
        onClose={() => {
          setError(null);
          setTyped("");
        }}
      >
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-4 px-5 pt-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-r`} className={label}>
                {ta("admin.common.reason")}
              </label>
              <input
                id={`${id}-r`}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={ta("admin.orders.delivered.reasonPlaceholder")}
                className={inputClass}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-e`} className={label}>
                {ta("admin.orders.delivered.evidence")}
              </label>
              <textarea
                id={`${id}-e`}
                rows={3}
                maxLength={1000}
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
                placeholder={ta("admin.orders.delivered.evidencePlaceholder")}
                aria-describedby={`${id}-e-h`}
                className={area}
              />
              <p id={`${id}-e-h`} className={hint}>
                {ta("admin.orders.delivered.evidenceHint")}
              </p>
            </div>
            {cod ? (
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-sm border border-line px-3 py-2.5 text-body-sm">
                <input
                  type="checkbox"
                  checked={cash}
                  onChange={(e) => setCash(e.target.checked)}
                  className="mt-0.5 size-4 accent-navy"
                />
                {ta("admin.orders.delivered.cash")}
              </label>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-c`} className={label}>
                {rich(ta("admin.confirm.typeToConfirm"), {
                  word: (
                    <span className="font-mono rounded-xs bg-sunken px-1.5 py-0.5 text-body-sm break-all text-ink">
                      {subOrderNo}
                    </span>
                  ),
                })}
              </label>
              <input
                id={`${id}-c`}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={cn(inputClass, "num")}
              />
            </div>
            {error ? <Alert>{error}</Alert> : null}
          </div>
          <Footer
            onBack={() => ref.current?.close()}
            busy={busy}
            disabled={typed.trim() !== subOrderNo}
            submit={ta("admin.orders.delivered.confirm")}
          />
        </form>
      </Sheet>
    </>
  );
}

// Resend ------------------------------------------------------------------------------------------------------------

/** Sends the latest update again to the customer, the shop or the rider (at most once every 2 minutes each). */
export function ResendButton({
  sellerOrderId,
  subOrderNo,
  hasRider,
}: {
  sellerOrderId: string;
  subOrderNo: string;
  hasRider: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [to, setTo] = useState<"customer" | "shop" | "rider">("customer");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = {
    customer: ta("admin.orders.resend.customer"),
    shop: ta("admin.orders.resend.shop"),
    rider: ta("admin.orders.resend.rider"),
  };

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.orderActions.resend({ sellerOrderId, to });
      ref.current?.close();
      toast(ta("admin.orders.resend.done", { who: who[to] }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Trigger size="sm" variant="ghost" onClick={() => ref.current?.showModal()}>
        <PaperPlaneTilt size={16} aria-hidden />
        {ta("admin.orders.resend.button")}
      </Trigger>
      <Sheet
        dialogRef={ref}
        titleId={`${id}-t`}
        title={ta("admin.orders.resend.title", { subOrderNo })}
        body={ta("admin.orders.resend.body")}
        onClose={() => setError(null)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset className="flex flex-col gap-2 px-5 pt-4">
            <legend className="sr-only">{ta("admin.orders.resend.to")}</legend>
            {(["customer", "shop", "rider"] as const)
              .filter((k) => k !== "rider" || hasRider)
              .map((k) => (
                <label
                  key={k}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2 text-body-sm",
                    to === k ? "border-navy bg-navy-subtle/40" : "border-line hover:border-control",
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-to`}
                    checked={to === k}
                    onChange={() => setTo(k)}
                    className="size-4 accent-navy"
                  />
                  {who[k]}
                </label>
              ))}
            {error ? <Alert>{error}</Alert> : null}
          </fieldset>
          <Footer onBack={() => ref.current?.close()} busy={busy} submit={ta("admin.orders.resend.confirm")} />
        </form>
      </Sheet>
    </>
  );
}
