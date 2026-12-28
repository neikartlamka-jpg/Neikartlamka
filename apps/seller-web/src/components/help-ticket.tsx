"use client";

import { useState } from "react";
import Link from "next/link";
import { TICKET_TOPIC_LABEL } from "@toumun/contracts/constants";
import { Button, inputClass } from "@toumun/ui-web";
import { formatDateTime } from "@toumun/utils/date";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ts } from "@toumun/i18n/seller";

/** Topics that make sense for a shop (the ticket topics are shared with customers). */
const TOPICS = ["order", "payment", "delivery", "product", "account", "website", "other"] as const;
type Topic = (typeof TOPICS)[number];
const LABEL: Record<Topic, string> = {
  ...TICKET_TOPIC_LABEL,
  payment: ts("seller.help.topicPayment"),
  product: ts("seller.help.topicProduct"),
  account: ts("seller.help.topicAccount"),
};

/** Seller help ticket (docs/phase1-gaps.md S9): opens a support ticket with support.report. */
export function HelpTicket() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);

  return (
    <form
      className="mt-3 flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const topic = String(data.get("topic") ?? "other") as Topic;
        const message = String(data.get("message") ?? "").trim();
        if (message.length < 10) return setError(ts("seller.help.tooShort"));
        setBusy(true);
        setError(null);
        setDone(null);
        try {
          const t = await clientApi.support.report({
            topic,
            message,
            page: "/help",
            grievance: false,
          });
          form.reset();
          setTicketId(t.id);
          setDone(
            ts("seller.help.ticketSent", {
              ticketNo: t.ticketNo,
              date: formatDateTime(t.acknowledgeBy),
            }),
          );
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor="help-topic" className="text-body-sm font-medium text-ink">
          {ts("seller.help.topicQuestion")}
        </label>
        <select id="help-topic" name="topic" defaultValue="order" className={inputClass}>
          {TOPICS.map((t) => (
            <option key={t} value={t}>
              {LABEL[t]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="help-message" className="text-body-sm font-medium text-ink">
          {ts("seller.help.yourMessage")}
        </label>
        <textarea
          id="help-message"
          name="message"
          rows={5}
          minLength={10}
          maxLength={2000}
          required
          aria-describedby="help-message-hint"
          className={`${inputClass} h-auto py-2.5`}
        />
        <p id="help-message-hint" className="text-caption text-ink-3">
          {ts("seller.help.messageHint")}
        </p>
      </div>
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      {done ? (
        <p role="status" className="text-body-sm text-success">
          {done}{" "}
          {ticketId ? (
            <Link href={`/disputes/${ticketId}`} className="font-medium text-navy underline underline-offset-2">
              {ts("seller.help.followTicket")}
            </Link>
          ) : null}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={busy}>
          {ts("seller.help.send")}
        </Button>
      </div>
    </form>
  );
}
