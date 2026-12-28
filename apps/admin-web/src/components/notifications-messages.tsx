"use client";

import { ta } from "@toumun/i18n/admin";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, DeviceMobile, EnvelopeSimple, Lock, PaperPlaneTilt } from "@phosphor-icons/react";
import {
  TEMPLATE_APPROVAL_STATUSES,
  type NotifyEvent,
  type NotifyTemplateRow,
  type TemplateApprovalStatus,
} from "@toumun/contracts";
import { Button, cn, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { channelName, Switch, type ChannelKey } from "./notifications-ui";
import { SaveBar } from "./save-bar";
import { toast } from "./toast";

const AUDIENCES = ["customer", "seller", "admin", "everyone"] as const;
const audienceName = (a: (typeof AUDIENCES)[number]) => ta(`admin.notifications.audience.${a}`);
const approvalName = (s: TemplateApprovalStatus) => ta(`admin.notifications.approval.${s}`);

const VAR_RE = /\{\{\s*([A-Za-z][A-Za-z0-9_]*)\s*\}\}/g;

/** Same filling-in as the server (lib/notification-templates.ts): a missing value falls back to the default. */
function fill(text: string, vars: Record<string, string>): string | null {
  let missing = false;
  const out = text.replace(VAR_RE, (_, k: string) => {
    const v = vars[k];
    if (!v) missing = true;
    return v ?? "";
  });
  return missing ? null : out;
}
const unknownIn = (text: string, allowed: Set<string>) =>
  [...text.matchAll(VAR_RE)].map((m) => m[1]!).filter((v) => !allowed.has(v));

interface Draft {
  enabled: boolean;
  title: string;
  body: string;
  templateId: string;
  dltTemplateId: string;
  approvalStatus: TemplateApprovalStatus | "";
}
const draftOf = (r: NotifyTemplateRow): Draft => ({
  enabled: r.enabled,
  title: r.title ?? "",
  body: r.body ?? "",
  templateId: r.templateId ?? "",
  dltTemplateId: r.dltTemplateId ?? "",
  approvalStatus: r.approvalStatus ?? "",
});

function ChannelEditor({ event, row }: { event: NotifyEvent; row: NotifyTemplateRow }) {
  const router = useRouter();
  const [d, setD] = useState<Draft>(() => draftOf(row));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<"title" | "body">("body");
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const base = draftOf(row);
  const dirty = JSON.stringify(d) !== JSON.stringify(base);
  const wording = row.channel === "inapp" || row.channel === "push" || row.channel === "email";
  const id = `tpl-${row.channel}`;
  const allowed = useMemo(() => new Set([...event.variables, "title", "body"]), [event.variables]);
  const unknown = [...new Set([...unknownIn(d.title, allowed), ...unknownIn(d.body, allowed)])];
  const vars = {
    ...event.sample,
    title: row.defaultTitle ?? "",
    body: row.defaultBody ?? "",
  };
  const shownTitle = (d.title.trim() && fill(d.title, vars)) || row.defaultTitle || event.label;
  const shownBody = (d.body.trim() && fill(d.body, vars)) || row.defaultBody || "";

  function insert(v: string) {
    const el = last.current === "title" ? titleRef.current : bodyRef.current;
    const key = last.current;
    const token = `{{${v}}}`;
    const at = el?.selectionStart ?? d[key].length;
    const end = el?.selectionEnd ?? at;
    const next = d[key].slice(0, at) + token + d[key].slice(end);
    setD({ ...d, [key]: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }

  async function save() {
    if (unknown.length) {
      setError(
        ta("admin.notifications.unknownVars", { vars: unknown.map((v) => `{{${v}}}`).join(", ") }),
      );
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await clientApi.admin.notifications.saveTemplate({
        code: row.code,
        channel: row.channel,
        enabled: d.enabled,
        ...(wording
          ? { title: d.title, body: d.body }
          : {
              templateId: d.templateId,
              ...(row.channel === "sms" ? { dltTemplateId: d.dltTemplateId } : {}),
              approvalStatus: d.approvalStatus || null,
            }),
      });
      toast(
        ta("admin.notifications.saved", { name: `${event.label} · ${channelName(row.channel)}` }),
      );
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  async function test() {
    setTesting(true);
    try {
      const r = await clientApi.admin.notifications.testSend({
        code: row.code,
        channel: row.channel,
      });
      toast(ta("admin.notifications.testSent", { to: r.to }));
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setTesting(false);
    }
  }

  const Icon =
    row.channel === "email" ? EnvelopeSimple : row.channel === "inapp" ? Bell : DeviceMobile;

  return (
    <div className="flex flex-col gap-5">
      <Switch
        id={`${id}-on`}
        checked={d.enabled}
        disabled={row.locked}
        onChange={(on) => setD({ ...d, enabled: on })}
        label={ta("admin.notifications.sendBy", { channel: channelName(row.channel) })}
        hint={
          row.locked
            ? ta("admin.notifications.lockedHint")
            : d.enabled
              ? ta("admin.notifications.onHint")
              : ta("admin.notifications.offHint")
        }
      />

      {wording ? (
        <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          <div className="flex min-w-0 flex-col gap-4">
            <Field
              id={`${id}-title`}
              label={
                row.channel === "email"
                  ? ta("admin.notifications.subject")
                  : ta("admin.notifications.titleLabel")
              }
              hint={ta("admin.notifications.blankDefault")}
            >
              <input
                ref={titleRef}
                id={`${id}-title`}
                value={d.title}
                maxLength={140}
                placeholder={row.defaultTitle ?? ""}
                aria-describedby={`${id}-title-hint`}
                onFocus={() => (last.current = "title")}
                onChange={(e) => setD({ ...d, title: e.target.value })}
                className={inputClass}
              />
            </Field>
            <Field
              id={`${id}-body`}
              label={ta("admin.notifications.bodyLabel")}
              hint={ta("admin.notifications.blankDefault")}
            >
              <textarea
                ref={bodyRef}
                id={`${id}-body`}
                value={d.body}
                rows={5}
                maxLength={1000}
                placeholder={row.defaultBody ?? ""}
                aria-describedby={`${id}-body-hint`}
                onFocus={() => (last.current = "body")}
                onChange={(e) => setD({ ...d, body: e.target.value })}
                className={cn(inputClass, "h-auto min-h-28 py-2")}
              />
            </Field>
            <div>
              <p className="text-caption font-medium text-ink-2" id={`${id}-vars`}>
                {ta("admin.notifications.insert")}
              </p>
              <div
                className="mt-1.5 flex flex-wrap gap-1.5"
                role="group"
                aria-labelledby={`${id}-vars`}
              >
                {event.variables.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => insert(v)}
                    className="font-mono inline-flex h-9 items-center rounded-sm border border-line bg-sunken px-2.5 text-caption text-ink hover:border-control"
                  >
                    {`{{${v}}}`}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div aria-live="polite">
            <p className="text-caption font-medium text-ink-2">
              {ta("admin.notifications.preview")}
            </p>
            <div className="mt-1.5 rounded-md border border-line bg-sunken/50 p-3">
              <div className="flex gap-3 rounded-sm border border-line bg-surface p-3 shadow-e1">
                <span className="mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-sm bg-navy text-white">
                  <Icon size={16} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-body-sm font-semibold break-words text-ink">{shownTitle}</p>
                  <p className="mt-0.5 text-body-sm break-words whitespace-pre-line text-ink-2">
                    {shownBody}
                  </p>
                </div>
              </div>
              <p className="mt-2 text-caption text-ink-3">
                {ta("admin.notifications.previewHint")}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-body-sm text-ink-2">
            {row.channel === "sms"
              ? ta("admin.notifications.smsIntro", {
                  vars: event.variables.map((v) => `##${v}##`).join(", "),
                })
              : ta("admin.notifications.whatsappIntro")}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id={`${id}-tid`}
              label={
                row.channel === "sms"
                  ? ta("admin.notifications.smsTemplateId")
                  : ta("admin.notifications.whatsappName")
              }
              hint={
                row.serverFallback
                  ? ta("admin.notifications.fallback", { value: row.serverFallback })
                  : ta("admin.notifications.noFallback")
              }
            >
              <input
                id={`${id}-tid`}
                value={d.templateId}
                maxLength={80}
                placeholder={row.serverFallback ?? ""}
                aria-describedby={`${id}-tid-hint`}
                onChange={(e) => setD({ ...d, templateId: e.target.value })}
                className={cn(inputClass, "font-mono")}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            {row.channel === "sms" ? (
              <Field
                id={`${id}-dlt`}
                label={ta("admin.notifications.dlt")}
                hint={ta("admin.notifications.dltHint")}
              >
                <input
                  id={`${id}-dlt`}
                  value={d.dltTemplateId}
                  inputMode="numeric"
                  maxLength={30}
                  aria-describedby={`${id}-dlt-hint`}
                  onChange={(e) => setD({ ...d, dltTemplateId: e.target.value.replace(/\D/g, "") })}
                  className={cn(inputClass, "num")}
                  autoComplete="off"
                />
              </Field>
            ) : null}
            <Field
              id={`${id}-approval`}
              label={ta("admin.notifications.approvalLabel")}
              hint={ta("admin.notifications.approvalHint")}
            >
              <select
                id={`${id}-approval`}
                value={d.approvalStatus}
                aria-describedby={`${id}-approval-hint`}
                onChange={(e) =>
                  setD({ ...d, approvalStatus: e.target.value as Draft["approvalStatus"] })
                }
                className={cn(inputClass, "py-0")}
              >
                <option value="">{ta("admin.notifications.approval.unknown")}</option>
                {TEMPLATE_APPROVAL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {approvalName(s)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </div>
      )}

      {unknown.length ? (
        <p className="text-body-sm text-danger" role="alert">
          {ta("admin.notifications.unknownVars", {
            vars: unknown.map((v) => `{{${v}}}`).join(", "),
          })}
        </p>
      ) : null}
      {error ? (
        <p className="text-body-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="secondary" loading={testing} onClick={test} disabled={!d.enabled}>
          <PaperPlaneTilt size={18} aria-hidden />
          {ta("admin.notifications.sendTest")}
        </Button>
        <span className="text-caption text-ink-3">{ta("admin.notifications.testHint")}</span>
      </div>
      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={save}
        onDiscard={() => {
          setD(base);
          setError(null);
        }}
      />
    </div>
  );
}

export function MessageTemplates({
  events,
  rows,
  initialCode,
}: {
  events: NotifyEvent[];
  rows: NotifyTemplateRow[];
  initialCode?: string;
}) {
  const [code, setCode] = useState(
    events.some((e) => e.code === initialCode) ? initialCode! : (events[0]?.code ?? ""),
  );
  const event = events.find((e) => e.code === code);
  const mine = rows.filter((r) => r.code === code);
  const [channel, setChannel] = useState<ChannelKey>((mine[0]?.channel as ChannelKey) ?? "inapp");
  const row = mine.find((r) => r.channel === channel) ?? mine[0];
  const editorRef = useRef<HTMLDivElement>(null);

  function pick(c: string) {
    setCode(c);
    const first = rows.find((r) => r.code === c);
    if (first) setChannel(first.channel as ChannelKey);
    // On phones the editor is below the list: bring it into view.
    if (window.matchMedia("(max-width: 1023px)").matches)
      requestAnimationFrame(() =>
        editorRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }),
      );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start">
      <nav
        aria-label={ta("admin.notifications.eventsLabel")}
        className="rounded-md border border-line bg-surface"
      >
        {AUDIENCES.map((aud) => {
          const list = events.filter((e) => e.audience === aud);
          if (!list.length) return null;
          return (
            <div key={aud} className="border-b border-line last:border-b-0">
              <p className="tracking-wide px-4 pt-3 pb-1 text-micro font-semibold text-ink-3 uppercase">
                {audienceName(aud)}
              </p>
              <ul className="pb-2">
                {list.map((e) => {
                  const channels = rows.filter((r) => r.code === e.code);
                  const off = channels.filter((r) => !r.enabled);
                  const current = e.code === code;
                  return (
                    <li key={e.code}>
                      <button
                        type="button"
                        aria-current={current ? "true" : undefined}
                        onClick={() => pick(e.code)}
                        className={cn(
                          "flex min-h-11 w-full flex-col items-start gap-0.5 px-4 py-2 text-left transition-colors",
                          current ? "bg-navy-subtle" : "hover:bg-row-hover",
                        )}
                      >
                        <span
                          className={cn(
                            "text-body-sm text-ink",
                            current && "font-semibold text-navy",
                          )}
                        >
                          {e.label}
                        </span>
                        <span className="text-caption text-ink-3">
                          {channels.map((r) => channelName(r.channel)).join(" · ")}
                          {off.length ? (
                            <span className="text-warning">
                              {" "}
                              · {ta("admin.notifications.offCount", { count: off.length })}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div ref={editorRef} className="scroll-mt-20">
        {event && row ? (
          <section aria-labelledby="tpl-title" className="rounded-md border border-line bg-surface">
            <header className="border-b border-line px-4 py-3">
              <h2 id="tpl-title" className="text-body font-semibold text-ink">
                {event.label}
              </h2>
              <p className="text-body-sm text-ink-2">{event.description}</p>
            </header>
            <div
              role="tablist"
              aria-label={ta("admin.notifications.channelsLabel")}
              className="flex scrollbar-none gap-1 overflow-x-auto border-b border-line px-3"
            >
              {mine.map((r) => (
                <button
                  key={r.channel}
                  type="button"
                  role="tab"
                  id={`tab-${r.channel}`}
                  aria-selected={r.channel === row.channel}
                  aria-controls="tpl-panel"
                  onClick={() => setChannel(r.channel as ChannelKey)}
                  className={cn(
                    "relative inline-flex h-11 shrink-0 items-center gap-1.5 px-3 text-body-sm whitespace-nowrap",
                    r.channel === row.channel
                      ? "font-semibold text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-navy"
                      : "text-ink-2 hover:text-ink",
                  )}
                >
                  {channelName(r.channel)}
                  {r.locked ? (
                    <Lock size={12} aria-label={ta("admin.notifications.locked")} />
                  ) : null}
                  {!r.enabled ? (
                    <span className="rounded-full bg-sunken px-1.5 text-micro text-ink-3">
                      {ta("admin.notifications.off")}
                    </span>
                  ) : null}
                  {r.approvalStatus ? (
                    <span className="rounded-full bg-sunken px-1.5 text-micro text-ink-3">
                      {approvalName(r.approvalStatus)}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
            <div
              id="tpl-panel"
              role="tabpanel"
              aria-labelledby={`tab-${row.channel}`}
              className="p-4"
            >
              <ChannelEditor
                key={`${row.code}-${row.channel}-${row.updatedAt ?? "default"}`}
                event={event}
                row={row}
              />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
