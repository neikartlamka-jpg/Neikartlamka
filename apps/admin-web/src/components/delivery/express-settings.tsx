"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import type { ExpressSettings } from "@toumun/contracts";
import { cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { dateTime } from "@/lib/format";
import { SwitchButton } from "../notifications-ui";
import { SaveBar } from "../save-bar";
import { toast } from "../toast";
import { clock12, hhmmToMin, minToHHMM } from "./shared";

/** Sunday first, like the API. */
const DAYS = [
  "admin.delivery.express.day.sun",
  "admin.delivery.express.day.mon",
  "admin.delivery.express.day.tue",
  "admin.delivery.express.day.wed",
  "admin.delivery.express.day.thu",
  "admin.delivery.express.day.fri",
  "admin.delivery.express.day.sat",
] as const;

type Form = {
  hours: { open: boolean; start: string; end: string }[];
  lastOrder: string;
  accept: string;
  pack: string;
  maxPrep: string;
  grace: string;
  atRisk: string;
};

const fromSettings = (s: ExpressSettings): Form => ({
  hours: s.hours.map((h) => ({
    open: h.open,
    start: minToHHMM(h.startMin),
    end: minToHHMM(h.endMin),
  })),
  lastOrder: s.lastOrderMin === null ? "" : minToHHMM(s.lastOrderMin),
  accept: String(s.acceptMinutes),
  pack: String(s.packMinutes),
  maxPrep: String(s.maxPrepMinutes),
  grace: String(s.cancelGraceMinutes),
  atRisk: String(s.atRiskMinutes),
});

function MinutesField({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-body-sm font-medium">
        {label}
      </label>
      <div className="flex">
        <input
          id={id}
          inputMode="numeric"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 2))}
          aria-describedby={`${id}-hint`}
          className={cn(inputClass, "num min-w-0 rounded-r-none")}
        />
        <span className="inline-flex h-11 items-center rounded-r-sm border border-l-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
          {ta("admin.delivery.zones.min")}
        </span>
      </div>
      <p id={`${id}-hint`} className="text-caption text-ink-3">
        {hint}
      </p>
    </div>
  );
}

/**
 * One-hour delivery settings (21 Dec): delivery hours per weekday, the last order time, and how long the shop has to
 * accept and pack. New values apply to orders placed afterwards; a placed order's deadlines never move.
 */
export function ExpressSettingsForm({ settings }: { settings: ExpressSettings }) {
  const router = useRouter();
  const id = useId();
  const [base, setBase] = useState(() => fromSettings(settings));
  const [f, setF] = useState(base);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(f) !== JSON.stringify(base);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const setDay = (i: number, patch: Partial<Form["hours"][number]>) =>
    setF((x) => ({ ...x, hours: x.hours.map((h, j) => (j === i ? { ...h, ...patch } : h)) }));

  const accept = Number(f.accept);
  const pack = Number(f.pack);
  const ride = 60 - accept - pack;

  async function save() {
    const hours = f.hours.map((h) => ({
      open: h.open,
      startMin: hhmmToMin(h.start),
      endMin: hhmmToMin(h.end),
    }));
    const bad = hours.findIndex(
      (h) => !Number.isFinite(h.startMin) || !Number.isFinite(h.endMin) || h.endMin <= h.startMin,
    );
    if (bad >= 0) return setError(ta("admin.delivery.express.hoursError", { day: ta(DAYS[bad]!) }));
    const lastOrderMin = f.lastOrder ? hhmmToMin(f.lastOrder) : null;
    if (lastOrderMin !== null && !Number.isFinite(lastOrderMin))
      return setError(ta("admin.delivery.express.lastOrderError"));
    const nums = {
      accept,
      pack,
      maxPrep: Number(f.maxPrep),
      grace: Number(f.grace),
      atRisk: Number(f.atRisk),
    };
    if (Object.values(nums).some((n) => !Number.isInteger(n)))
      return setError(ta("admin.delivery.express.numberError"));
    if (accept + pack >= 60) return setError(ta("admin.delivery.express.tooLong"));
    setSaving(true);
    setError(null);
    try {
      const saved = await clientApi.admin.delivery.saveExpressSettings({
        hours,
        lastOrderMin,
        acceptMinutes: nums.accept,
        packMinutes: nums.pack,
        maxPrepMinutes: nums.maxPrep,
        cancelGraceMinutes: nums.grace,
        atRiskMinutes: nums.atRisk,
      });
      const next = fromSettings(saved);
      setBase(next);
      setF(next);
      toast(ta("admin.delivery.express.saved"));
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-5 px-4 py-4">
      <p className="text-body-sm text-ink-2">{ta("admin.delivery.express.intro")}</p>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-body-sm font-semibold">
          {ta("admin.delivery.express.hours")}
        </legend>
        <ul className="divide-y divide-line rounded-sm border border-line">
          {f.hours.map((h, i) => (
            <li key={DAYS[i]} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              <SwitchButton
                id={`${id}-d${i}`}
                checked={h.open}
                onChange={(open) => setDay(i, { open })}
                label={ta("admin.delivery.express.openOn", { day: ta(DAYS[i]!) })}
              />
              <span className="w-24 text-body-sm font-medium">{ta(DAYS[i]!)}</span>
              {h.open ? (
                <span className="flex min-w-0 flex-1 items-center gap-2 max-sm:basis-full">
                  <label htmlFor={`${id}-s${i}`} className="sr-only">
                    {ta("admin.delivery.express.opensAt", { day: ta(DAYS[i]!) })}
                  </label>
                  <input
                    id={`${id}-s${i}`}
                    type="time"
                    step={300}
                    value={h.start}
                    onChange={(e) => setDay(i, { start: e.target.value })}
                    className={cn(
                      inputClass,
                      "num min-w-0 flex-1 px-2 max-sm:text-body-sm sm:w-36 sm:flex-none",
                    )}
                  />
                  <span aria-hidden className="text-ink-3">
                    –
                  </span>
                  <label htmlFor={`${id}-e${i}`} className="sr-only">
                    {ta("admin.delivery.express.closesAt", { day: ta(DAYS[i]!) })}
                  </label>
                  <input
                    id={`${id}-e${i}`}
                    type="time"
                    step={300}
                    value={h.end}
                    onChange={(e) => setDay(i, { end: e.target.value })}
                    className={cn(
                      inputClass,
                      "num min-w-0 flex-1 px-2 max-sm:text-body-sm sm:w-36 sm:flex-none",
                    )}
                  />
                </span>
              ) : (
                <span className="text-body-sm text-ink-3">
                  {ta("admin.delivery.express.closed")}
                </span>
              )}
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-last`} className="text-body-sm font-medium">
            {ta("admin.delivery.express.lastOrder")}
          </label>
          <input
            id={`${id}-last`}
            type="time"
            step={300}
            value={f.lastOrder}
            onChange={(e) => set("lastOrder", e.target.value)}
            aria-describedby={`${id}-last-hint`}
            className={cn(inputClass, "num sm:w-40")}
          />
          <p id={`${id}-last-hint`} className="text-caption text-ink-3">
            {f.lastOrder
              ? ta("admin.delivery.express.lastOrderHint", {
                  time: clock12(hhmmToMin(f.lastOrder) || 0),
                })
              : ta("admin.delivery.express.lastOrderNone")}
          </p>
        </div>
        <MinutesField
          id={`${id}-acc`}
          label={ta("admin.delivery.express.accept")}
          hint={ta("admin.delivery.express.acceptHint")}
          value={f.accept}
          onChange={(v) => set("accept", v)}
        />
        <MinutesField
          id={`${id}-pack`}
          label={ta("admin.delivery.express.pack")}
          hint={ta("admin.delivery.express.packHint")}
          value={f.pack}
          onChange={(v) => set("pack", v)}
        />
        <MinutesField
          id={`${id}-prep`}
          label={ta("admin.delivery.express.maxPrep")}
          hint={ta("admin.delivery.express.maxPrepHint")}
          value={f.maxPrep}
          onChange={(v) => set("maxPrep", v)}
        />
        <MinutesField
          id={`${id}-grace`}
          label={ta("admin.delivery.express.grace")}
          hint={ta("admin.delivery.express.graceHint")}
          value={f.grace}
          onChange={(v) => set("grace", v)}
        />
        <MinutesField
          id={`${id}-risk`}
          label={ta("admin.delivery.express.atRisk")}
          hint={ta("admin.delivery.express.atRiskHint")}
          value={f.atRisk}
          onChange={(v) => set("atRisk", v)}
        />
      </div>

      <div className="bg-head rounded-sm border border-line px-4 py-3" aria-live="polite">
        <p className="text-caption font-medium text-ink-3">
          {ta("admin.delivery.express.timeline")}
        </p>
        {Number.isFinite(ride) && accept > 0 && pack > 0 ? (
          <>
            <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-sunken" aria-hidden>
              <span className="bg-navy" style={{ width: `${(accept / 60) * 100}%` }} />
              <span className="bg-navy/55" style={{ width: `${(pack / 60) * 100}%` }} />
              <span
                className={ride > 0 ? "bg-success/70" : "bg-danger"}
                style={{ width: `${(Math.max(ride, 0) / 60) * 100}%` }}
              />
            </div>
            <p
              className={cn(
                "mt-2 text-body-sm",
                ride <= 0 ? "font-medium text-danger" : "text-ink-2",
              )}
            >
              {ride > 0
                ? ta("admin.delivery.express.timelineText", { accept, pack, ride })
                : ta("admin.delivery.express.tooLong")}
            </p>
          </>
        ) : (
          <p className="mt-1 text-body-sm text-ink-3">—</p>
        )}
      </div>

      {settings.updatedAt ? (
        <p className="text-caption text-ink-3">
          {ta("admin.delivery.express.lastChanged", {
            when: dateTime(settings.updatedAt),
            who: settings.updatedBy ?? "—",
          })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <SaveBar
        dirty={dirty}
        saving={saving}
        onSave={() => void save()}
        onDiscard={() => {
          setF(base);
          setError(null);
        }}
        message={ta("admin.delivery.express.unsaved")}
      />
    </div>
  );
}
