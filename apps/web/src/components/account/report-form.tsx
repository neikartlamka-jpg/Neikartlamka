"use client";

import { useState } from "react";
import Link from "@/components/link";
import { CheckCircle } from "@phosphor-icons/react";
import { TICKET_TOPICS } from "@toumun/contracts/constants";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { richText } from "@/lib/rich-text";

import { useT } from "@toumun/i18n/react";
import { formatWeekdayTime } from "@toumun/utils/date";

type Topic = (typeof TICKET_TOPICS)[number];

/** "Report a problem": opens a support ticket and shows its number. */
export function ReportForm({
  orders,
  initialOrderId,
  page,
}: {
  orders: { id: string; label: string }[];
  initialOrderId?: string | null;
  page?: string;
}) {
  const t = useT();
  const [topic, setTopic] = useState<Topic>(initialOrderId ? "order" : "other");
  const [orderId, setOrderId] = useState(initialOrderId ?? "");
  const [message, setMessage] = useState("");
  const [grievance, setGrievance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ ticketNo: string; acknowledgeBy: string } | null>(null);

  if (done) {
    return (
      <div
        role="status"
        className="flex flex-col items-start gap-2 rounded-md bg-success-subtle p-4 text-ink"
      >
        <p className="flex items-center gap-2 text-body font-semibold">
          <CheckCircle size={22} weight="fill" aria-hidden className="text-success" />{" "}
          {t("web.account.report.done")}
        </p>
        <p className="text-body-sm">
          {richText(
            t("web.account.report.doneBody", {
              date: formatWeekdayTime(done.acknowledgeBy),
            }),
            { ticketNo: <span className="font-semibold tabular-nums">{done.ticketNo}</span> },
          )}
        </p>
        <Link
          href="/account/support"
          className="text-body-sm font-medium text-navy hover:underline"
        >
          {t("web.account.report.seeTickets")}
        </Link>
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await clientApi.support.report({
            topic,
            message: message.trim(),
            orderId: orderId || undefined,
            page,
            grievance,
          });
          setDone(r);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="topic" label={t("web.account.report.topic")}>
          <select
            id="topic"
            className={inputClass}
            value={topic}
            onChange={(e) => setTopic(e.target.value as Topic)}
          >
            {TICKET_TOPICS.map((tp) => (
              <option key={tp} value={tp}>
                {t(`ticketTopic.${tp}`)}
              </option>
            ))}
          </select>
        </Field>
        {orders.length ? (
          <Field id="order" label={t("web.account.report.order")}>
            <select
              id="order"
              className={inputClass}
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
            >
              <option value="">{t("web.account.report.notAboutOrder")}</option>
              {orders.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      <Field
        id="message"
        label={t("web.account.report.message")}
        hint={t("web.account.report.messageHint")}
      >
        <textarea
          id="message"
          required
          minLength={10}
          maxLength={2000}
          rows={5}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          className="rounded-sm border border-control bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-3 hover:border-ink"
        />
      </Field>
      <label className="flex items-start gap-2 text-body-sm text-ink-2">
        <input
          type="checkbox"
          checked={grievance}
          onChange={(e) => setGrievance(e.target.checked)}
          className="mt-0.5 size-4 accent-navy"
        />
        <span>{t("web.account.report.grievance")}</span>
      </label>
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={busy}>
          {t("web.account.report.send")}
        </Button>
      </div>
    </form>
  );
}
