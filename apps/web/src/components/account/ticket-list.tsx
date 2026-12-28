"use client";

import { useState } from "react";
import Link from "@/components/link";
import type { MyTicket } from "@toumun/contracts";
import type { Tone } from "@toumun/ui-web";
import { Badge, Button, cn, EmptyState } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useT } from "@toumun/i18n/react";
import { formatDayTime } from "@toumun/utils/date";

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";
// Same text on the server and in the browser (am/pm casing differs between them with Intl): see formatDayTime.
const fmt = { format: (d: Date) => formatDayTime(d) };
const TONE: Record<MyTicket["status"], Tone> = {
  open: "info",
  acknowledged: "navy",
  resolved: "success",
  closed: "neutral",
};

export function TicketList({ initial }: { initial: MyTicket[] }) {
  const tr = useT();
  const [tickets, setTickets] = useState(initial);
  if (!tickets.length) {
    return (
      <EmptyState
        className={PANEL}
        title={tr("web.account.tickets.empty")}
        body={tr("web.account.tickets.emptyBody")}
        action={
          <Link href="/help#report" className="font-medium text-navy hover:underline">
            {tr("footer.reportProblem")}
          </Link>
        }
      />
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {tickets.map((t) => (
        <TicketCard
          key={t.id}
          ticket={t}
          onChange={(n) => setTickets((all) => all.map((x) => (x.id === n.id ? n : x)))}
        />
      ))}
    </ul>
  );
}

function TicketCard({
  ticket: t,
  onChange,
}: {
  ticket: MyTicket;
  onChange: (t: MyTicket) => void;
}) {
  const tr = useT();
  const [open, setOpen] = useState(t.status === "open" || t.status === "acknowledged");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className={cn(PANEL, "p-4 sm:p-5")}>
      <button
        type="button"
        className="flex w-full flex-wrap items-start justify-between gap-2 text-left"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="min-w-0">
          <span className="block text-body font-semibold text-ink">{t.subject}</span>
          <span className="block text-caption text-ink-3 tabular-nums">
            {t.ticketNo} · {fmt.format(new Date(t.createdAt))}
            {t.order
              ? ` · ${tr("web.account.tickets.order", { orderNo: t.order.subOrderNo })}`
              : ""}
            {t.kind === "grievance" ? ` · ${tr("web.account.tickets.grievance")}` : ""}
            {t.kind === "dispute" ? ` · ${tr("web.account.tickets.dispute")}` : ""}
          </span>
        </span>
        <Badge tone={TONE[t.status]}>{t.statusLabel}</Badge>
      </button>
      {open ? (
        <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
          <ol className="flex flex-col gap-2">
            {t.messages.map((m) => (
              <li
                key={m.id}
                className={cn(
                  "max-w-[85%] rounded-md px-3 py-2 text-body-sm whitespace-pre-line",
                  m.authorRole === "seller"
                    ? "self-start bg-sunken text-ink"
                    : m.fromSupport
                      ? "self-start bg-navy-subtle text-ink"
                      : "self-end bg-canvas text-ink",
                )}
              >
                <span className="block text-caption text-ink-3">
                  {m.authorRole === "seller"
                    ? tr("web.account.tickets.shop")
                    : m.fromSupport
                      ? tr("web.account.tickets.support")
                      : tr("web.account.tickets.you")}{" "}
                  · {fmt.format(new Date(m.createdAt))}
                </span>
                {m.body}
              </li>
            ))}
          </ol>
          {t.status !== "closed" ? (
            <form
              className="flex flex-col gap-2 sm:flex-row sm:items-end"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  onChange(await clientApi.support.reply({ id: t.id, message: reply.trim() }));
                  setReply("");
                } catch (err) {
                  setError(errorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label className="flex flex-1 flex-col gap-1">
                <span className="sr-only">{tr("web.account.tickets.reply")}</span>
                <textarea
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  required
                  minLength={2}
                  maxLength={2000}
                  rows={2}
                  placeholder={tr("web.account.tickets.replyPlaceholder")}
                  className="rounded-sm border border-control bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-3 hover:border-ink"
                />
              </label>
              <Button type="submit" loading={busy}>
                {tr("web.account.tickets.send")}
              </Button>
            </form>
          ) : (
            <p className="text-caption text-ink-3">{tr("web.account.tickets.closed")}</p>
          )}
          {error ? (
            <p role="alert" className="text-body-sm text-danger">
              {error}
            </p>
          ) : null}
          {t.order ? (
            <Link
              href={`/orders/${t.order.id}`}
              className="text-body-sm font-medium text-navy hover:underline"
            >
              {tr("web.account.tickets.openOrder", { orderNo: t.order.orderNo })}
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
