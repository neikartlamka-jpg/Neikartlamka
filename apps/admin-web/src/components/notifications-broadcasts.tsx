"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Megaphone, UsersThree } from "@phosphor-icons/react";
import type { BroadcastSegment } from "@toumun/contracts";
import { Button, cn, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";

type Window = "all" | "recent" | "lapsed";

/** "2026-12-26T09:30" in IST → an ISO instant. */
const istToIso = (local: string) => new Date(`${local}:00+05:30`).toISOString();
/** Now + 1 hour, rounded to the quarter hour, as a datetime-local value in IST. */
function defaultLocal() {
  const d = new Date(Date.now() + 60 * 60_000 + 5.5 * 3_600_000);
  d.setUTCMinutes(Math.ceil(d.getUTCMinutes() / 15) * 15, 0, 0);
  return d.toISOString().slice(0, 16);
}

export function BroadcastComposer({
  localities,
  limits,
  startOpen,
}: {
  localities: string[];
  limits: { perDay: number; usedToday: number; perPersonHours: number };
  startOpen: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(startOpen);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [href, setHref] = useState("");
  const [push, setPush] = useState(true);
  const [inapp, setInapp] = useState(true);
  const [places, setPlaces] = useState<string[]>([]);
  const [win, setWin] = useState<Window>("all");
  const [days, setDays] = useState(30);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState(defaultLocal);
  const [reach, setReach] = useState<{ count: number; withApp: number; heldBack: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  const segment: BroadcastSegment = {
    localities: places,
    lastOrderWithinDays: win === "recent" ? days : null,
    noOrderForDays: win === "lapsed" ? days : null,
  };
  const segKey = JSON.stringify(segment);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await clientApi.admin.notifications.broadcastAudience({
          segment: JSON.parse(segKey),
        });
        if (live) setReach(r);
      } catch {
        if (live) setReach(null);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [segKey, open]);

  const left = Math.max(0, limits.perDay - limits.usedToday);
  const channels = [...(push ? (["push"] as const) : []), ...(inapp ? (["inapp"] as const) : [])];
  const people = push && !inapp ? (reach?.withApp ?? 0) : (reach?.count ?? 0);

  function check(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (title.trim().length < 3) return setError(ta("admin.notifications.broadcast.err.title"));
    if (body.trim().length < 5) return setError(ta("admin.notifications.broadcast.err.body"));
    if (href && !/^\/[A-Za-z0-9/_\-?=&.%]*$/.test(href.trim()))
      return setError(ta("admin.notifications.broadcast.err.link"));
    if (!channels.length) return setError(ta("admin.notifications.broadcast.err.channels"));
    if (when === "later" && new Date(istToIso(at)).getTime() < Date.now())
      return setError(ta("admin.notifications.broadcast.err.past"));
    if (!people) return setError(ta("admin.notifications.broadcast.err.nobody"));
    setConfirm(true);
  }

  if (!open)
    return (
      <Button onClick={() => setOpen(true)}>
        <Megaphone size={18} aria-hidden />
        {ta("admin.notifications.broadcast.new")}
      </Button>
    );

  return (
    <section aria-labelledby={`${uid}-t`} className="rounded-md border border-line bg-surface">
      <header className="border-b border-line px-4 py-3">
        <h2 id={`${uid}-t`} className="text-body font-semibold text-ink">
          {ta("admin.notifications.broadcast.new")}
        </h2>
        <p className="text-body-sm text-ink-2">
          {ta("admin.notifications.broadcast.rules", {
            left,
            perDay: limits.perDay,
            hours: limits.perPersonHours,
          })}
        </p>
      </header>
      <form
        onSubmit={check}
        className="grid gap-5 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]"
        noValidate
      >
        <div className="flex min-w-0 flex-col gap-4">
          <Field
            id={`${uid}-title`}
            label={ta("admin.notifications.broadcast.title")}
            hint={ta("admin.notifications.broadcast.titleHint", { n: 65 - title.length })}
          >
            <input
              id={`${uid}-title`}
              value={title}
              maxLength={65}
              onChange={(e) => setTitle(e.target.value)}
              aria-describedby={`${uid}-title-hint`}
              className={inputClass}
              required
            />
          </Field>
          <Field
            id={`${uid}-body`}
            label={ta("admin.notifications.broadcast.body")}
            hint={ta("admin.notifications.broadcast.bodyHint", { n: 240 - body.length })}
          >
            <textarea
              id={`${uid}-body`}
              value={body}
              rows={3}
              maxLength={240}
              onChange={(e) => setBody(e.target.value)}
              aria-describedby={`${uid}-body-hint`}
              className={cn(inputClass, "h-auto min-h-24 py-2")}
              required
            />
          </Field>
          <Field
            id={`${uid}-href`}
            label={ta("admin.notifications.broadcast.link")}
            hint={ta("admin.notifications.broadcast.linkHint")}
          >
            <input
              id={`${uid}-href`}
              value={href}
              maxLength={200}
              placeholder="/offers"
              onChange={(e) => setHref(e.target.value)}
              aria-describedby={`${uid}-href-hint`}
              className={cn(inputClass, "font-mono")}
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body-sm font-medium text-ink">
              {ta("admin.notifications.broadcast.how")}
            </legend>
            <label className="flex min-h-11 items-center gap-3 text-body-sm">
              <input
                type="checkbox"
                checked={push}
                onChange={(e) => setPush(e.target.checked)}
                className="size-5 accent-navy"
              />
              {ta("admin.notifications.broadcast.channel.push")}
            </label>
            <label className="flex min-h-11 items-center gap-3 text-body-sm">
              <input
                type="checkbox"
                checked={inapp}
                onChange={(e) => setInapp(e.target.checked)}
                className="size-5 accent-navy"
              />
              {ta("admin.notifications.broadcast.channel.inapp")}
            </label>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body-sm font-medium text-ink">
              {ta("admin.notifications.broadcast.when")}
            </legend>
            <label className="flex min-h-11 items-center gap-3 text-body-sm">
              <input
                type="radio"
                name={`${uid}-when`}
                checked={when === "now"}
                onChange={() => setWhen("now")}
                className="size-5 accent-navy"
              />
              {ta("admin.notifications.broadcast.now")}
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex min-h-11 items-center gap-3 text-body-sm">
                <input
                  type="radio"
                  name={`${uid}-when`}
                  checked={when === "later"}
                  onChange={() => setWhen("later")}
                  className="size-5 accent-navy"
                />
                {ta("admin.notifications.broadcast.later")}
              </label>
              {when === "later" ? (
                <input
                  type="datetime-local"
                  aria-label={ta("admin.notifications.broadcast.laterAt")}
                  value={at}
                  onChange={(e) => setAt(e.target.value)}
                  className={cn(inputClass, "w-auto max-w-full")}
                />
              ) : null}
            </div>
            <p className="text-caption text-ink-3">
              {ta("admin.notifications.broadcast.quietHours")}
            </p>
          </fieldset>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-body-sm font-medium text-ink">
              {ta("admin.notifications.broadcast.where")}
            </legend>
            <p className="text-caption text-ink-3">
              {ta("admin.notifications.broadcast.whereHint")}
            </p>
            <div
              className="max-h-56 overflow-y-auto rounded-sm border border-line p-1"
              role="group"
              aria-label={ta("admin.notifications.broadcast.where")}
            >
              {localities.map((l) => (
                <label
                  key={l}
                  className="hover:bg-row-hover flex min-h-11 items-center gap-3 rounded-xs px-2 text-body-sm"
                >
                  <input
                    type="checkbox"
                    checked={places.includes(l)}
                    onChange={(e) =>
                      setPlaces(e.target.checked ? [...places, l] : places.filter((x) => x !== l))
                    }
                    className="size-5 accent-navy"
                  />
                  <span className="min-w-0 truncate">{l}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-body-sm font-medium text-ink">
              {ta("admin.notifications.broadcast.orders")}
            </legend>
            {(
              [
                ["all", ta("admin.notifications.broadcast.orders.all")],
                ["recent", ta("admin.notifications.broadcast.orders.recent")],
                ["lapsed", ta("admin.notifications.broadcast.orders.lapsed")],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="flex min-h-11 items-center gap-3 text-body-sm">
                <input
                  type="radio"
                  name={`${uid}-win`}
                  checked={win === v}
                  onChange={() => setWin(v)}
                  className="size-5 accent-navy"
                />
                {label}
              </label>
            ))}
            {win !== "all" ? (
              <label className="mt-1 flex items-center gap-2 text-body-sm">
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={days}
                  onChange={(e) => setDays(Math.min(365, Math.max(1, Number(e.target.value) || 1)))}
                  className={cn(inputClass, "num w-24")}
                />
                {ta("admin.notifications.broadcast.days")}
              </label>
            ) : null}
          </fieldset>
          <div className="rounded-md border border-line bg-sunken/50 p-3" aria-live="polite">
            <p className="flex items-center gap-2 text-body-sm font-semibold text-ink">
              <UsersThree size={18} aria-hidden />
              {reach
                ? ta("admin.notifications.broadcast.reach", {
                    count: people,
                  })
                : ta("admin.notifications.broadcast.counting")}
            </p>
            {reach ? (
              <p className="mt-1 text-caption text-ink-3">
                {ta("admin.notifications.broadcast.reachDetail", {
                  app: reach.withApp.toLocaleString("en-IN"),
                  held: reach.heldBack.toLocaleString("en-IN"),
                })}
              </p>
            ) : null}
          </div>
          {error ? (
            <p className="text-body-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={!left}>
              {when === "now"
                ? ta("admin.notifications.broadcast.send")
                : ta("admin.notifications.broadcast.schedule")}
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {ta("admin.common.cancel")}
            </Button>
          </div>
          {!left ? (
            <p className="text-caption text-warning">
              {ta("admin.notifications.broadcast.limitReached")}
            </p>
          ) : null}
        </div>
      </form>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={
          when === "now"
            ? ta("admin.notifications.broadcast.confirmNow", {
                count: people,
              })
            : ta("admin.notifications.broadcast.confirmLater", {
                count: people,
              })
        }
        body={ta("admin.notifications.broadcast.confirmBody")}
        confirmLabel={
          when === "now"
            ? ta("admin.notifications.broadcast.send")
            : ta("admin.notifications.broadcast.schedule")
        }
        done={
          when === "now"
            ? ta("admin.notifications.broadcast.sent")
            : ta("admin.notifications.broadcast.scheduled")
        }
        onConfirm={async () => {
          try {
            await clientApi.admin.notifications.createBroadcast({
              title: title.trim(),
              body: body.trim(),
              href: href.trim() || null,
              channels,
              segment,
              sendAt: when === "later" ? istToIso(at) : null,
            });
          } catch (e) {
            throw new Error(errorMessage(e));
          }
          setTitle("");
          setBody("");
          setHref("");
          setOpen(false);
          router.refresh();
        }}
      />
    </section>
  );
}

export function CancelBroadcast({ id, title }: { id: string; title: string }) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.notifications.broadcast.cancel"),
        variant: "secondary",
        size: "sm",
        className: "h-11",
      }}
      title={ta("admin.notifications.broadcast.cancelTitle", { title })}
      body={ta("admin.notifications.broadcast.cancelBody")}
      confirmLabel={ta("admin.notifications.broadcast.cancelConfirm")}
      destructive
      reason="required"
      done={ta("admin.notifications.broadcast.cancelled")}
      onConfirm={(reason) =>
        clientApi.admin.notifications.cancelBroadcast({ id, reason: reason ?? "" })
      }
    />
  );
}
