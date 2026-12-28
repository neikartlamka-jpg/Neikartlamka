"use client";

/**
 * Grievance and dispute actions (phase2plan.md 4.5): acknowledge, escalate to the grievance officer, resolve
 * (disputes pick an outcome), close, reopen, take it, write in the thread, open a new dispute.
 */
import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Check, MagnifyingGlass, Plus, UserCircle } from "@phosphor-icons/react";
import { Button, buttonClass, cn } from "@toumun/ui-web";
import { DISPUTE_OUTCOMES, type DisputeOutcome } from "@toumun/contracts";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";
import { money } from "@/lib/format";
import { ActionButton } from "./action-dialog";
import { ConfirmDialog } from "./confirm-dialog";
import { toast } from "./toast";

const care = () => clientApi.admin.care;

export function AcknowledgeButton({ id, primary = true }: { id: string; primary?: boolean }) {
  return (
    <ActionButton
      label={ta("admin.care.ack")}
      title={ta("admin.care.ackTitle")}
      body={ta("admin.care.ackBody")}
      confirmLabel={ta("admin.care.ack")}
      variant={primary ? "primary" : "secondary"}
      icon={<Check size={18} aria-hidden />}
      reason="optional"
      reasonLabel={ta("admin.care.noteInternal")}
      done={ta("admin.care.acked")}
      run={(note) => care().action({ id, action: "acknowledge", note })}
    />
  );
}

export function EscalateButton({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.care.escalate"), icon: <ArrowUpRight size={18} aria-hidden /> }}
      title={ta("admin.care.escalateTitle")}
      body={ta("admin.care.escalateBody")}
      confirmLabel={ta("admin.care.escalate")}
      reason="required"
      reasonLabel={ta("admin.care.escalateReason")}
      done={ta("admin.care.escalated")}
      onConfirm={(note) => care().action({ id, action: "escalate", note })}
    />
  );
}

export function TakeButton({ id }: { id: string }) {
  return (
    <ActionButton
      label={ta("admin.care.take")}
      title={ta("admin.care.take")}
      confirmLabel={ta("admin.care.take")}
      icon={<UserCircle size={18} aria-hidden />}
      skipConfirm
      done={ta("admin.care.taken")}
      run={() => care().action({ id, action: "assign_me" })}
    />
  );
}

export function CloseButton({ id }: { id: string }) {
  return (
    <ActionButton
      label={ta("admin.care.close")}
      title={ta("admin.care.closeTitle")}
      body={ta("admin.care.closeBody")}
      confirmLabel={ta("admin.care.close")}
      reason="optional"
      done={ta("admin.care.closed")}
      run={(note) => care().action({ id, action: "close", note })}
    />
  );
}

export function ReopenButton({ id }: { id: string }) {
  return (
    <ActionButton
      label={ta("admin.care.reopen")}
      title={ta("admin.care.reopenTitle")}
      confirmLabel={ta("admin.care.reopen")}
      reason="required"
      done={ta("admin.care.reopened")}
      run={(note) => care().action({ id, action: "reopen", note })}
    />
  );
}

const OUTCOME_LABEL: Record<DisputeOutcome, string> = {
  refund_full: ta("admin.care.outcome.refund_full"),
  refund_partial: ta("admin.care.outcome.refund_partial"),
  replacement: ta("admin.care.outcome.replacement"),
  seller_wins: ta("admin.care.outcome.seller_wins"),
  withdrawn: ta("admin.care.outcome.withdrawn"),
  other: ta("admin.care.outcome.other"),
};

/** Resolve: a decision the customer is sent. Disputes also choose an outcome; a refund is made on the order page. */
export function ResolveButton({
  id,
  dispute,
  orderHref,
  primary = true,
}: {
  id: string;
  dispute: boolean;
  orderHref: string | null;
  primary?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  const router = useRouter();
  const fid = useId();
  const [outcome, setOutcome] = useState<DisputeOutcome | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refund = outcome === "refund_full" || outcome === "refund_partial";
  const field = "mt-1.5 block w-full rounded-sm border border-control bg-surface px-3 text-body hover:border-ink";
  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant: primary ? "primary" : "secondary" })}
        onClick={() => ref.current?.showModal()}
      >
        <Check size={18} aria-hidden />
        {ta("admin.care.resolve")}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={`${fid}-t`}
        data-sheet="bottom"
        onClose={() => setError(null)}
        className="max-w-md m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        <form
          className="flex flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            const note = String(new FormData(e.currentTarget).get("note") ?? "").trim();
            if (dispute && !outcome) return setError(ta("admin.care.pickOutcome"));
            if (note.length < 3) return setError(ta("admin.care.writeDecision"));
            setBusy(true);
            setError(null);
            try {
              await care().action({ id, action: "resolve", outcome: outcome || undefined, note });
              ref.current?.close();
              toast(ta("admin.care.resolved"));
              router.refresh();
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="flex flex-col gap-4 px-5 pt-5">
            <div>
              <h2 id={`${fid}-t`} className="text-h3 font-semibold">
                {ta("admin.care.resolveTitle")}
              </h2>
              <p className="mt-1.5 text-body-sm text-ink-2">{ta("admin.care.resolveBody")}</p>
            </div>
            {dispute ? (
              <fieldset>
                <legend className="text-body-sm font-medium">{ta("admin.care.outcome")}</legend>
                <div className="mt-1.5 grid gap-1.5">
                  {DISPUTE_OUTCOMES.map((o) => (
                    <label
                      key={o}
                      className={cn(
                        "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 text-body-sm",
                        outcome === o ? "border-navy bg-navy-subtle" : "border-line hover:border-control",
                      )}
                    >
                      <input
                        type="radio"
                        name="outcome"
                        value={o}
                        checked={outcome === o}
                        onChange={() => setOutcome(o)}
                        className="size-4 accent-navy"
                      />
                      {OUTCOME_LABEL[o]}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            {refund ? (
              <p className="rounded-sm bg-info-subtle px-3 py-2 text-body-sm text-ink">
                {ta("admin.care.refundHint")}{" "}
                {orderHref ? (
                  <a href={orderHref} className="font-medium text-navy underline">
                    {ta("admin.care.openOrder")}
                  </a>
                ) : null}
              </p>
            ) : null}
            <label htmlFor={`${fid}-n`} className="text-body-sm font-medium">
              {ta("admin.care.decision")}
              <textarea id={`${fid}-n`} name="note" rows={3} maxLength={500} required className={`${field} py-2`} />
              <span className="mt-1 block text-caption font-normal text-ink-3">{ta("admin.care.decisionHint")}</span>
            </label>
            {error ? (
              <p role="alert" className="text-body-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
          <div className="mt-5 flex justify-end gap-2 border-t border-line px-5 py-3 max-sm:flex-col-reverse max-sm:[&>*]:w-full">
            <Button type="button" variant="secondary" onClick={() => ref.current?.close()}>
              {ta("admin.common.cancel")}
            </Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {ta("admin.care.resolve")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}

type Audience = "everyone" | "internal" | "customer" | "seller";

/** Write in the thread: to everyone, an internal note, or what the customer / shop said by phone. */
export function CareReplyForm({ id, dispute, closed }: { id: string; dispute: boolean; closed: boolean }) {
  const router = useRouter();
  const fid = useId();
  const [to, setTo] = useState<Audience>("everyone");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options: Audience[] = dispute ? ["everyone", "internal", "customer", "seller"] : ["everyone", "internal", "customer"];
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (body.trim().length < 2) return setError(ta("admin.support.writeFirst"));
        setBusy(true);
        setError(null);
        try {
          await care().message({
            id,
            body: body.trim(),
            internal: to === "internal",
            onBehalfOf: to === "customer" || to === "seller" ? to : undefined,
          });
          setBody("");
          toast(to === "internal" ? ta("admin.support.noteAdded") : ta("admin.support.replySent"));
          router.refresh();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset>
        <legend className="sr-only">{ta("admin.care.writeAs")}</legend>
        <div className="flex flex-wrap gap-1.5">
          {options.map((o) => (
            <label
              key={o}
              className={cn(
                "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-body-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-navy",
                to === o ? "border-navy bg-navy-subtle font-medium text-navy" : "border-line text-ink-2 hover:border-control",
              )}
            >
              <input type="radio" name={`${fid}-to`} value={o} checked={to === o} onChange={() => setTo(o)} className="sr-only" />
              {ta(`admin.care.to.${o}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor={`${fid}-b`} className="sr-only">
        {ta("admin.care.message")}
      </label>
      <textarea
        id={`${fid}-b`}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={4}
        maxLength={2000}
        placeholder={ta(`admin.care.placeholder.${to}`)}
        className={cn(
          "w-full rounded-sm border px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink",
          to === "internal" ? "border-warning/50 bg-warning-subtle/40" : "border-control bg-surface",
        )}
      />
      <p className="text-caption text-ink-3">{ta(`admin.care.hint.${to}`)}</p>
      {closed && to === "everyone" ? <p className="text-caption text-ink-3">{ta("admin.support.closedHint")}</p> : null}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="secondary" disabled={busy} aria-busy={busy || undefined}>
          {to === "internal" ? ta("admin.support.addNote") : ta("admin.care.send")}
        </Button>
      </div>
    </form>
  );
}

type Found = { sellerOrderId: string; subOrderNo: string; orderNo: string; storeName: string; customerName: string; status: string; totalPaise: number };

/** Opens a dispute on one shop's part of an order. Search by order number or the customer's phone. */
export function OpenDisputeButton({ fromTicketId, initialQuery }: { fromTicketId?: string; initialQuery?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  const router = useRouter();
  const fid = useId();
  const [q, setQ] = useState(initialQuery ?? "");
  const [found, setFound] = useState<Found[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = "mt-1.5 block w-full rounded-sm border border-control bg-surface px-3 text-body hover:border-ink";

  async function search() {
    if (q.trim().length < 3) return setError(ta("admin.care.dispute.searchShort"));
    setError(null);
    try {
      const r = await care().disputableOrders({ q: q.trim() });
      setFound(r);
      setPick(r.length === 1 ? r[0]!.sellerOrderId : null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <button type="button" className={buttonClass({ variant: fromTicketId ? "secondary" : "primary" })} onClick={() => {
          ref.current?.showModal();
          // A prefilled order number (from a help ticket) is searched as the dialog opens.
          if (initialQuery && initialQuery.length >= 3 && found === null) void search();
        }}>
        <Plus size={18} aria-hidden />
        {fromTicketId ? ta("admin.care.dispute.fromTicket") : ta("admin.care.dispute.open")}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={`${fid}-t`}
        data-sheet="bottom"
        className="max-w-lg m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        <form
          className="flex max-h-[85dvh] flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const subject = String(f.get("subject") ?? "").trim();
            const message = String(f.get("message") ?? "").trim();
            if (!pick) return setError(ta("admin.care.dispute.pickOrder"));
            if (subject.length < 5) return setError(ta("admin.care.dispute.subjectShort"));
            if (message.length < 10) return setError(ta("admin.care.dispute.messageShort"));
            setBusy(true);
            setError(null);
            try {
              const r = await care().openDispute({ sellerOrderId: pick, subject, message, fromTicketId });
              ref.current?.close();
              toast(ta("admin.care.dispute.opened", { no: r.ticketNo }));
              router.push(`/support/disputes/${r.id}`);
            } catch (err) {
              setError(errorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="flex flex-col gap-4 overflow-y-auto px-5 pt-5">
            <div>
              <h2 id={`${fid}-t`} className="text-h3 font-semibold">
                {ta("admin.care.dispute.title")}
              </h2>
              <p className="mt-1.5 text-body-sm text-ink-2">{ta("admin.care.dispute.body")}</p>
            </div>
            <div>
              <label htmlFor={`${fid}-q`} className="text-body-sm font-medium">
                {ta("admin.care.dispute.find")}
              </label>
              <div className="mt-1.5 flex gap-2">
                <input
                  id={`${fid}-q`}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void search();
                    }
                  }}
                  placeholder={ta("admin.care.dispute.findPlaceholder")}
                  className="h-11 min-w-0 flex-1 rounded-sm border border-control bg-surface px-3 text-body hover:border-ink"
                />
                <Button type="button" variant="secondary" onClick={search} aria-label={ta("admin.care.dispute.search")}>
                  <MagnifyingGlass size={18} aria-hidden />
                  <span className="max-sm:sr-only">{ta("admin.care.dispute.search")}</span>
                </Button>
              </div>
            </div>
            {found ? (
              found.length ? (
                <fieldset>
                  <legend className="sr-only">{ta("admin.care.dispute.pickOrder")}</legend>
                  <div className="grid gap-1.5">
                    {found.map((o) => (
                      <label
                        key={o.sellerOrderId}
                        className={cn(
                          "flex min-h-14 cursor-pointer items-center gap-3 rounded-sm border px-3 py-2 text-body-sm",
                          pick === o.sellerOrderId ? "border-navy bg-navy-subtle" : "border-line hover:border-control",
                        )}
                      >
                        <input
                          type="radio"
                          name="pick"
                          checked={pick === o.sellerOrderId}
                          onChange={() => setPick(o.sellerOrderId)}
                          className="size-4 shrink-0 accent-navy"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="num block font-medium">{o.subOrderNo}</span>
                          <span className="block truncate text-caption text-ink-3">
                            {o.storeName} · {o.customerName}
                          </span>
                        </span>
                        <span className="num shrink-0">{money(o.totalPaise)}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <p className="text-body-sm text-ink-3">{ta("admin.care.dispute.none")}</p>
              )
            ) : null}
            <label htmlFor={`${fid}-s`} className="text-body-sm font-medium">
              {ta("admin.care.dispute.subject")}
              <input id={`${fid}-s`} name="subject" maxLength={120} required className={`${field} h-11`} placeholder={ta("admin.care.dispute.subjectPlaceholder")} />
            </label>
            <label htmlFor={`${fid}-m`} className="text-body-sm font-medium">
              {ta("admin.care.dispute.message")}
              <textarea id={`${fid}-m`} name="message" rows={4} maxLength={2000} required className={`${field} py-2`} />
              <span className="mt-1 block text-caption font-normal text-ink-3">{ta("admin.care.dispute.messageHint")}</span>
            </label>
            {error ? (
              <p role="alert" className="text-body-sm text-danger">
                {error}
              </p>
            ) : null}
          </div>
          <div className="mt-5 flex justify-end gap-2 border-t border-line px-5 py-3 max-sm:flex-col-reverse max-sm:[&>*]:w-full">
            <Button type="button" variant="secondary" onClick={() => ref.current?.close()}>
              {ta("admin.common.cancel")}
            </Button>
            <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
              {ta("admin.care.dispute.create")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
