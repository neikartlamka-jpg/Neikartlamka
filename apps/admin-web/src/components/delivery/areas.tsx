"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { MagnifyingGlass, Plus } from "@phosphor-icons/react";
import type { DeliveryLocality, DeliveryPincodeRow } from "@toumun/contracts";
import { Button, cn, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "../confirm-dialog";
import { SwitchButton } from "../notifications-ui";
import { toast } from "../toast";
import { Chip } from "../ui";

/** Pincodes we deliver to (phase2plan.md 4.11): switching one off or on needs a reason, which is logged. */
export function PincodeList({ rows }: { rows: DeliveryPincodeRow[] }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [pending, setPending] = useState<DeliveryPincodeRow | null>(null);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s
      ? rows.filter(
          (r) =>
            r.pincode.includes(s) ||
            r.locality.toLowerCase().includes(s) ||
            r.district.toLowerCase().includes(s),
        )
      : rows;
  }, [q, rows]);
  const turningOn = pending ? !pending.serviceable : false;
  return (
    <div>
      <div className="border-b border-line px-4 py-3">
        <label htmlFor={`${id}-q`} className="sr-only">
          {ta("admin.delivery.areas.search")}
        </label>
        <div className="md:max-w-xs relative">
          <MagnifyingGlass
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
          />
          <input
            id={`${id}-q`}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={ta("admin.delivery.areas.search")}
            className={cn(inputClass, "h-10 pl-9")}
          />
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="px-4 py-6 text-center text-body-sm text-ink-3">
          {ta("admin.delivery.areas.noMatch")}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {shown.map((r) => (
            <li key={r.pincode} className="flex items-center gap-x-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-body-sm font-medium">
                  <span className="num">{r.pincode}</span>
                  <span className="text-ink-2"> · {r.locality}</span>
                </p>
                <p className="text-caption text-ink-3">
                  {ta("admin.delivery.areas.line", {
                    district: r.district,
                    localities: r.localities,
                    town: r.townLocalities,
                    orders: r.orders30d,
                  })}
                </p>
              </div>
              <span className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                {!r.codAllowed ? (
                  <Chip tone="neutral">{ta("admin.delivery.areas.noCod")}</Chip>
                ) : null}
                <Chip tone={r.serviceable ? "success" : "neutral"}>
                  {r.serviceable ? ta("admin.delivery.areas.on") : ta("admin.delivery.areas.off")}
                </Chip>
              </span>
              <SwitchButton
                id={`${id}-${r.pincode}`}
                checked={r.serviceable}
                onChange={() => setPending(r)}
                label={ta(
                  r.serviceable
                    ? "admin.delivery.areas.turnOffFor"
                    : "admin.delivery.areas.turnOnFor",
                  {
                    pincode: r.pincode,
                  },
                )}
              />
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(o) => {
          if (!o) setPending(null);
        }}
        title={
          pending
            ? ta(turningOn ? "admin.delivery.areas.onTitle" : "admin.delivery.areas.offTitle", {
                pincode: pending.pincode,
              })
            : ""
        }
        body={turningOn ? ta("admin.delivery.areas.onBody") : ta("admin.delivery.areas.offBody")}
        confirmLabel={
          turningOn ? ta("admin.delivery.areas.turnOn") : ta("admin.delivery.areas.turnOff")
        }
        destructive={!turningOn}
        reason="required"
        reasonHint={ta("admin.delivery.areas.reasonHint")}
        done={
          turningOn ? ta("admin.delivery.areas.turnedOn") : ta("admin.delivery.areas.turnedOff")
        }
        onConfirm={async (reason) => {
          if (!pending) return;
          await clientApi.admin.delivery.setPincode({
            pincode: pending.pincode,
            serviceable: turningOn,
            reason: reason ?? "",
          });
        }}
      />
    </div>
  );
}

/**
 * Lamka town (the one-hour promise): tick the localities that are in town. Saved as a whole list with a reason; the
 * checkout uses it for orders placed from then on.
 */
export function TownLocalities({
  localities,
  pincodes,
}: {
  localities: DeliveryLocality[];
  pincodes: DeliveryPincodeRow[];
}) {
  const router = useRouter();
  const id = useId();
  const initial = useMemo(
    () => new Set(localities.filter((l) => l.isExpress).map((l) => l.id)),
    [localities],
  );
  const [picked, setPicked] = useState<Set<string>>(initial);
  // After a save (or anyone else's change) the page data changes: start again from the saved list.
  const initialKey = [...initial].sort().join(",");
  const [seenKey, setSeenKey] = useState(initialKey);
  if (seenKey !== initialKey) {
    setSeenKey(initialKey);
    setPicked(new Set(initial));
  }
  const [confirm, setConfirm] = useState(false);
  const [adding, setAdding] = useState(false);
  const changed = picked.size !== initial.size || [...picked].some((x) => !initial.has(x));

  const groups = useMemo(() => {
    const m = new Map<string, DeliveryLocality[]>();
    for (const l of localities) m.set(l.pincode, [...(m.get(l.pincode) ?? []), l]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [localities]);
  const name = (pin: string) => pincodes.find((p) => p.pincode === pin)?.locality;

  return (
    <div>
      {localities.length === 0 ? (
        <p className="px-4 py-4 text-body-sm text-ink-3">{ta("admin.delivery.town.empty")}</p>
      ) : (
        <div className="flex flex-col gap-4 px-4 py-4">
          {groups.map(([pin, list]) => (
            <fieldset key={pin} className="min-w-0">
              <legend className="mb-1.5 text-caption font-medium text-ink-3">
                <span className="num">{pin}</span>
                {name(pin) ? ` · ${name(pin)}` : ""}
              </legend>
              <div className="flex flex-wrap gap-2">
                {list.map((l) => {
                  const on = picked.has(l.id);
                  return (
                    <label
                      key={l.id}
                      className={cn(
                        "inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-body-sm transition-colors",
                        on
                          ? "border-navy bg-navy-subtle font-medium text-navy"
                          : "border-line bg-surface text-ink-2 hover:border-control",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          const next = new Set(picked);
                          if (on) next.delete(l.id);
                          else next.add(l.id);
                          setPicked(next);
                        }}
                        className="size-4 accent-navy"
                      />
                      {l.name}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
        <p className="mr-auto text-caption text-ink-3" aria-live="polite">
          {ta("admin.delivery.town.count", { count: picked.size, total: localities.length })}
        </p>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setAdding((a) => !a)}
          aria-expanded={adding}
        >
          <Plus size={16} aria-hidden /> {ta("admin.delivery.town.addLocality")}
        </Button>
        {changed ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(initial))}>
              {ta("admin.savebar.discard")}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setConfirm(true)}>
              {ta("admin.delivery.town.save")}
            </Button>
          </>
        ) : null}
      </div>
      {adding ? (
        <AddLocality
          pincodes={pincodes}
          onDone={() => {
            setAdding(false);
            router.refresh();
          }}
          idPrefix={id}
        />
      ) : null}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={ta("admin.delivery.town.confirmTitle")}
        body={ta("admin.delivery.town.confirmBody", { count: picked.size })}
        confirmLabel={ta("admin.delivery.town.save")}
        reason="required"
        done={ta("admin.delivery.town.saved")}
        onConfirm={async (reason) => {
          await clientApi.admin.delivery.setTownLocalities({
            ids: [...picked],
            reason: reason ?? "",
          });
        }}
      />
    </div>
  );
}

function AddLocality({
  pincodes,
  onDone,
  idPrefix,
}: {
  pincodes: DeliveryPincodeRow[];
  onDone: () => void;
  idPrefix: string;
}) {
  const id = `${idPrefix}-add`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const coords = String(f.get("coords") ?? "").trim();
    const m = /^(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(coords);
    if (!m) return setError(ta("admin.delivery.town.coordsError"));
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.delivery.addLocality({
        name: String(f.get("name") ?? "").trim(),
        pincode: String(f.get("pincode") ?? ""),
        lat: Number(m[1]),
        lng: Number(m[2]),
        isExpress: f.get("town") === "on",
      });
      toast(ta("admin.delivery.town.added"));
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-3 border-t border-line bg-navy-subtle/30 px-4 py-4"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id={`${id}-name`} label={ta("admin.delivery.town.localityName")}>
          <input
            id={`${id}-name`}
            name="name"
            required
            minLength={2}
            maxLength={60}
            className={inputClass}
          />
        </Field>
        <Field id={`${id}-pin`} label={ta("admin.delivery.town.pincode")}>
          <select id={`${id}-pin`} name="pincode" required defaultValue="" className={inputClass}>
            <option value="" disabled>
              {ta("admin.delivery.town.choosePincode")}
            </option>
            {pincodes.map((p) => (
              <option key={p.pincode} value={p.pincode}>
                {p.pincode} · {p.locality}
              </option>
            ))}
          </select>
        </Field>
        <Field
          id={`${id}-coords`}
          label={ta("admin.delivery.town.coords")}
          hint={ta("admin.delivery.town.coordsHint")}
        >
          <input
            id={`${id}-coords`}
            name="coords"
            required
            inputMode="decimal"
            placeholder="24.33350, 93.68010"
            aria-describedby={`${id}-coords-hint`}
            className={cn(inputClass, "num")}
          />
        </Field>
      </div>
      <label className="inline-flex min-h-11 items-center gap-2 text-body-sm">
        <input type="checkbox" name="town" defaultChecked className="size-4 accent-navy" />
        {ta("admin.delivery.town.inTown")}
      </label>
      {error ? (
        <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {ta("admin.delivery.town.addLocality")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {ta("admin.common.cancel")}
        </Button>
      </div>
    </form>
  );
}
