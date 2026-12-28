"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "./cn";

/*
 * Notification preferences on the web (phase1plan.md 9.6): one row per kind of message, one switch per
 * channel. Shared by the shop site (audience "customer") and Seller Hub (audience "seller"); each passes
 * its own load/save so this package needs no API client. Labels and descriptions come from the server.
 */

export type NotifyChannel = "push" | "whatsapp" | "email" | "sms";

/** The shape of `notifications.preferences` (packages/contracts/src/account.ts). */
export interface NotifyPrefsShape {
  topics: ReadonlyArray<{
    topic: string;
    label: string;
    description: string;
    locked: boolean;
    channels: ReadonlyArray<{ channel: NotifyChannel; enabled: boolean; available: boolean }>;
  }>;
}

type Topic<P extends NotifyPrefsShape> = P["topics"][number]["topic"];

export const CHANNEL_NAME: Record<NotifyChannel, string> = {
  push: "App notifications",
  whatsapp: "WhatsApp",
  email: "Email",
  sms: "SMS",
};

const DEFAULT_HINT: Record<NotifyChannel, string> = {
  push: "Install the NEIKart app and allow notifications to get these.",
  whatsapp: "WhatsApp isn't switched on yet.",
  email: "Add an email to your account to get these.",
  sms: "Needs a mobile number on your account.",
};

const ORDER: NotifyChannel[] = ["push", "whatsapp", "email", "sms"];

/** Words the grid says itself. Defaults are English; the shop site passes its translations. */
export interface NotifyPrefsCopy {
  intro: string;
  locked: string;
  tryAgain: string;
  saveError: string;
  /** Column heads and the "why is this off" lines. */
  channel: Record<NotifyChannel, string>;
  /** Under each switch on phones, where four columns share 320 px. */
  channelShort: Record<NotifyChannel, string>;
  defaultHint: Record<NotifyChannel, string>;
  switchLabel: (channel: string, topic: string) => string;
  /** Translated name and line for a topic; the server's English is used when this returns nothing. */
  topic?: (topic: string) => { label: string; description: string } | undefined;
}

const DEFAULT_COPY: NotifyPrefsCopy = {
  intro:
    "Everything also appears in your notifications on the website and in the app. That list is always on.",
  locked: "Needed to complete your orders, so these can't be turned off.",
  tryAgain: "Try again",
  saveError: "Couldn't save that change. Please try again.",
  channel: CHANNEL_NAME,
  channelShort: { ...CHANNEL_NAME, push: "App" },
  defaultHint: DEFAULT_HINT,
  switchLabel: (channel, topic) => `${channel} for ${topic}`,
};

export function NotificationPreferencesGrid<P extends NotifyPrefsShape>({
  load,
  save,
  hints,
  reloadKey,
  describeError,
  copy: copyIn,
  className,
}: {
  load: () => Promise<P>;
  save: (input: { topic: Topic<P>; channel: NotifyChannel; enabled: boolean }) => Promise<P>;
  /** Overrides for the "why is this off" line under an unavailable channel. */
  hints?: Partial<Record<NotifyChannel, string>>;
  /** Change it to load again (e.g. after the WhatsApp opt-in changes). */
  reloadKey?: unknown;
  describeError?: (e: unknown) => string;
  copy?: Partial<NotifyPrefsCopy>;
  className?: string;
}) {
  const copy = { ...DEFAULT_COPY, ...copyIn };
  const describe = describeError ?? (() => copy.saveError);
  const [prefs, setPrefs] = useState<P | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  const reload = useCallback(async () => {
    try {
      setPrefs(await loadRef.current());
      setLoadError(null);
    } catch (e) {
      setLoadError(describe(e));
    }
    // describe is a plain formatter; a new identity shouldn't refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, reloadKey]);

  async function toggle(topic: Topic<P>, channel: NotifyChannel, enabled: boolean) {
    if (!prefs) return;
    const before = prefs;
    const key = `${topic}:${channel}`;
    setBusy(key);
    setError(null);
    setPrefs({
      ...prefs,
      topics: prefs.topics.map((t) =>
        t.topic === topic
          ? {
              ...t,
              channels: t.channels.map((c) => (c.channel === channel ? { ...c, enabled } : c)),
            }
          : t,
      ),
    });
    try {
      setPrefs(await save({ topic, channel, enabled }));
    } catch (e) {
      setPrefs(before);
      setError(describe(e));
    } finally {
      setBusy(null);
    }
  }

  if (loadError && !prefs)
    return (
      <div className={cn("flex flex-col items-start gap-2", className)}>
        <p role="alert" className="text-body-sm text-danger">
          {loadError}
        </p>
        <button
          type="button"
          onClick={() => void reload()}
          className="text-body-sm font-medium text-navy underline underline-offset-2 hover:no-underline"
        >
          {copy.tryAgain}
        </button>
      </div>
    );
  if (!prefs)
    return <div className={cn("animate-pulse h-40 rounded-sm bg-sunken", className)} aria-hidden />;

  const columns = ORDER.filter((ch) =>
    prefs.topics.some((t) => t.channels.some((c) => c.channel === ch)),
  );
  const unavailable = columns.filter((ch) =>
    prefs.topics.some((t) => t.channels.some((c) => c.channel === ch && !c.available)),
  );
  const hintId = (ch: NotifyChannel) => `notify-hint-${ch}`;
  // Columns share the row on small phones (320 px) instead of a fixed minimum that pushes "SMS" off screen.
  const grid = { gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` };

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <p className="text-body-sm text-ink-2">{copy.intro}</p>
      <div className="hidden items-end gap-4 border-b border-line pb-2 sm:flex">
        <span className="flex-1" />
        <span className="grid shrink-0 gap-2 sm:w-96" style={grid} aria-hidden="true">
          {columns.map((ch) => (
            <span key={ch} className="text-center text-caption font-medium text-ink-3">
              {copy.channel[ch]}
            </span>
          ))}
        </span>
      </div>
      <ul className="divide-y divide-line">
        {prefs.topics.map((t) => {
          const noteId = `notify-locked-${t.topic}`;
          const words = copy.topic?.(t.topic) ?? t;
          return (
            <li
              key={t.topic}
              className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:gap-4"
            >
              <div className="min-w-0 flex-1">
                <p className="text-body-sm font-medium text-ink">{words.label}</p>
                <p className="text-caption text-ink-3">{words.description}</p>
                {t.locked ? (
                  <p id={noteId} className="mt-0.5 text-caption text-ink-2">
                    {copy.locked}
                  </p>
                ) : null}
              </div>
              <div className="grid w-full shrink-0 gap-1 sm:w-96 sm:gap-2" style={grid}>
                {columns.map((ch) => {
                  const c = t.channels.find((x) => x.channel === ch);
                  if (!c) return <span key={ch} />;
                  const on = t.locked ? true : c.enabled && c.available;
                  const disabled = t.locked || !c.available || busy === `${t.topic}:${ch}`;
                  return (
                    <span key={ch} className="flex min-w-0 flex-col items-center gap-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={on}
                        aria-label={copy.switchLabel(copy.channel[ch], words.label)}
                        aria-describedby={t.locked ? noteId : !c.available ? hintId(ch) : undefined}
                        disabled={disabled}
                        onClick={() => void toggle(t.topic as Topic<P>, ch, !on)}
                        className={cn(
                          "relative inline-flex h-6 w-10 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                          on ? "bg-navy" : "bg-control",
                        )}
                      >
                        <span
                          className={cn(
                            "inline-block size-4 rounded-full bg-white shadow-e1 transition-transform",
                            on ? "translate-x-5" : "translate-x-1",
                          )}
                        />
                      </button>
                      <span
                        aria-hidden="true"
                        className="max-w-full truncate text-center text-caption text-ink-3 sm:hidden"
                      >
                        {copy.channelShort[ch]}
                      </span>
                    </span>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
      {unavailable.length ? (
        <ul className="flex flex-col gap-1 text-caption text-ink-3">
          {unavailable.map((ch) => (
            <li key={ch} id={hintId(ch)}>
              <span className="font-medium text-ink-2">{copy.channel[ch]}:</span>{" "}
              {hints?.[ch] ?? copy.defaultHint[ch]}
            </li>
          ))}
        </ul>
      ) : null}
      <p aria-live="polite" className="text-body-sm text-danger">
        {error ?? ""}
      </p>
    </div>
  );
}
