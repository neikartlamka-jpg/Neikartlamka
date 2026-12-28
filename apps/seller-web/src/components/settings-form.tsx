"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { DeliveryMode, OpeningHours, ShopSettings } from "@toumun/contracts";
import { WEEK_DAYS } from "@toumun/contracts/constants";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { clientApi, errorMessage } from "@/lib/client-api";
import { deliveryChargeHint, deliveryChargeText } from "@/components/delivery-charge";
import { km } from "@/lib/format";
import { ts } from "@toumun/i18n/seller";

const DAY: Record<(typeof WEEK_DAYS)[number], string> = {
  mon: ts("seller.settings.dayMon"),
  tue: ts("seller.settings.dayTue"),
  wed: ts("seller.settings.dayWed"),
  thu: ts("seller.settings.dayThu"),
  fri: ts("seller.settings.dayFri"),
  sat: ts("seller.settings.daySat"),
  sun: ts("seller.settings.daySun"),
};
const RADII = [1000, 2000, 3000, 5000, 8000, 10000, 15000];

export function SettingsForm({
  settings,
  localities = [],
}: {
  settings: ShopSettings;
  /** Locality names customers pick at checkout, for "Chosen localities". */
  localities?: string[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<DeliveryMode>(settings.deliveryMode);
  const [pincodes, setPincodes] = useState<string[]>(settings.deliveryPincodes);
  const [pinDraft, setPinDraft] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [zones, setZones] = useState<string[]>(settings.deliveryLocalities);
  const zoneOptions = [...new Set([...localities, ...settings.deliveryLocalities])].sort((a, b) =>
    a.localeCompare(b),
  );

  function addPincode() {
    const pin = pinDraft.replace(/\s/g, "");
    if (!/^[1-9]\d{5}$/.test(pin)) return setPinError(ts("seller.settings.pinInvalid"));
    setPinError(null);
    setPinDraft("");
    if (!pincodes.includes(pin)) setPincodes((p) => [...p, pin]);
  }
  const [open, setOpen] = useState<Record<string, boolean>>(
    Object.fromEntries(WEEK_DAYS.map((d) => [d, settings.openingHours[d] !== null])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const phone = normalizeIndianMobile(String(f.get("phone") ?? ""));
    const hours = {} as OpeningHours;
    for (const d of WEEK_DAYS) {
      const from = String(f.get(`${d}-from`) ?? "");
      const to = String(f.get(`${d}-to`) ?? "");
      if (open[d] && from >= to) {
        setSaved(false);
        return setError(ts("seller.settings.closingAfterOpening", { day: DAY[d] }));
      }
      hours[d] = open[d] ? [from, to] : null;
    }
    if (!phone) {
      setSaved(false);
      return setError(ts("seller.settings.phoneRequired"));
    }
    if (mode === "pincodes" && pincodes.length === 0) {
      setSaved(false);
      return setError(ts("seller.settings.pincodeRequired"));
    }
    if (mode === "zones" && zones.length === 0) {
      setSaved(false);
      return setError(ts("seller.settings.localityRequired"));
    }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await clientApi.onboarding.updateSettings({
        tagline: String(f.get("tagline") ?? "").trim() || null,
        story: String(f.get("story") ?? "").trim() || null,
        phone,
        prepMinutes: Number(f.get("prepMinutes")),
        deliveryRadiusM: Number(f.get("deliveryRadiusM") ?? settings.deliveryRadiusM),
        deliveryMode: mode,
        deliveryPincodes: pincodes,
        deliveryLocalities: zones,
        minOrderPaise: Math.round(Number(f.get("minOrder") || 0) * 100),
        openingHours: hours,
      });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const radii = RADII.includes(settings.deliveryRadiusM)
    ? RADII
    : [...RADII, settings.deliveryRadiusM].sort((a, b) => a - b);
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-8">
      <section
        aria-labelledby="about"
        className="rounded-sm border border-line bg-surface p-5 md:p-6"
      >
        <h2 id="about" className="text-h3 font-semibold text-ink">
          {ts("seller.settings.aboutShop")}
        </h2>
        <div className="mt-5 flex flex-col gap-5">
          <Field
            id="tagline"
            label={ts("seller.settings.taglineLabel")}
            hint={ts("seller.settings.taglineHint")}
          >
            <input
              id="tagline"
              name="tagline"
              maxLength={120}
              defaultValue={settings.tagline ?? ""}
              aria-describedby="tagline-hint"
              className={inputClass}
            />
          </Field>
          <Field
            id="story"
            label={ts("seller.settings.storyLabel")}
            hint={ts("seller.settings.storyHint")}
          >
            <textarea
              id="story"
              name="story"
              rows={4}
              maxLength={1200}
              defaultValue={settings.story ?? ""}
              aria-describedby="story-hint"
              className={`${inputClass} h-auto py-2.5`}
            />
          </Field>
          <Field
            id="phone"
            label={ts("seller.settings.shopPhone")}
            hint={ts("seller.settings.shopPhoneHint")}
          >
            <input
              id="phone"
              name="phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              defaultValue={settings.phone.replace(/^\+91/, "")}
              aria-describedby="phone-hint"
              className={`${inputClass} tabular-nums`}
            />
          </Field>
          <p className="text-body-sm text-ink-2">
            {ts("seller.settings.address", { address: settings.address })}
          </p>
        </div>
      </section>

      <section
        aria-labelledby="orders"
        className="rounded-sm border border-line bg-surface p-5 md:p-6"
      >
        <h2 id="orders" className="text-h3 font-semibold text-ink">
          {ts("seller.settings.ordersDelivery")}
        </h2>
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Field
            id="prepMinutes"
            label={ts("seller.settings.prepLabel")}
            hint={ts("seller.settings.prepHint")}
          >
            <input
              id="prepMinutes"
              name="prepMinutes"
              type="number"
              inputMode="numeric"
              min={5}
              max={240}
              step={5}
              defaultValue={settings.prepMinutes}
              aria-describedby="prepMinutes-hint"
              className={`${inputClass} tabular-nums`}
            />
          </Field>
          <Field
            id="minOrder"
            label={ts("seller.settings.minOrderLabel")}
            hint={ts("seller.settings.minOrderHint")}
          >
            <input
              id="minOrder"
              name="minOrder"
              type="number"
              inputMode="numeric"
              min={0}
              max={10000}
              step={10}
              defaultValue={settings.minOrderPaise / 100}
              aria-describedby="minOrder-hint"
              className={`${inputClass} tabular-nums`}
            />
          </Field>
          <div className="flex flex-col gap-1.5">
            <span className="text-body-sm font-medium text-ink">{ts("seller.settings.deliveryCharge")}</span>
            <p className="flex min-h-11 items-center rounded-sm bg-sunken px-3 text-body text-ink tabular-nums">
              {deliveryChargeText(settings)}
            </p>
            <p className="text-body-sm text-ink-3">{deliveryChargeHint(settings)}</p>
          </div>
        </div>
        <fieldset className="mt-6 flex flex-col gap-4 border-t border-line pt-5">
          <legend className="text-body-sm font-semibold text-ink">{ts("seller.settings.whereDeliver")}</legend>
          <p className="-mt-1 text-body-sm text-ink-2">
            {ts("seller.settings.outsideAreaWeb")}
          </p>
          <div className="flex flex-col gap-2">
            {(
              [
                ["radius", ts("seller.settings.modeRadius"), ts("seller.settings.modeRadiusNote")],
                [
                  "pincodes",
                  ts("seller.settings.modePincodes"),
                  ts("seller.settings.modePincodesNote"),
                ],
                ["zones", ts("seller.settings.modeZones"), ts("seller.settings.modeZonesNoteWeb")],
              ] as const
            ).map(([value, label, note]) => (
              <label
                key={value}
                htmlFor={`delivery-${value}`}
                className="grid min-h-11 cursor-pointer grid-cols-[auto_1fr] items-start gap-x-3 rounded-sm border border-line px-3 py-2.5 text-body-sm font-medium text-ink has-checked:border-navy has-checked:bg-navy-subtle"
              >
                <input
                  id={`delivery-${value}`}
                  type="radio"
                  name="deliveryMode"
                  value={value}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                  className="row-span-2 mt-0.5 size-5 shrink-0 accent-navy"
                />
                {label}
                <span className="font-normal col-start-2 text-caption text-ink-3">{note}</span>
              </label>
            ))}
          </div>

          {mode === "radius" ? (
            <Field id="deliveryRadiusM" label={ts("seller.settings.howFar")}>
              <select
                id="deliveryRadiusM"
                name="deliveryRadiusM"
                defaultValue={settings.deliveryRadiusM}
                className={inputClass}
              >
                {radii.map((r) => (
                  <option key={r} value={r}>
                    {ts("seller.settings.upTo", { distance: km(r) })}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          {mode === "pincodes" ? (
            <div className="flex flex-col gap-2">
              <Field
                id="pincode-add"
                label={ts("seller.settings.addPincode")}
                error={pinError ?? undefined}
                hint={ts("seller.settings.addPincodeHint")}
              >
                <div className="flex gap-2">
                  <input
                    id="pincode-add"
                    inputMode="numeric"
                    maxLength={6}
                    value={pinDraft}
                    onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, ""))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addPincode();
                      }
                    }}
                    aria-invalid={pinError ? true : undefined}
                    aria-describedby={pinError ? "pincode-add-error" : "pincode-add-hint"}
                    className={`${inputClass} max-w-40 tabular-nums`}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={addPincode}
                    disabled={pincodes.length >= 50}
                  >
                    {ts("seller.common.add")}
                  </Button>
                </div>
              </Field>
              {pincodes.length ? (
                <ul className="flex flex-wrap gap-2" aria-label={ts("seller.settings.pincodesList")}>
                  {pincodes.map((pin) => (
                    <li
                      key={pin}
                      className="inline-flex items-center gap-1 rounded-full border border-line bg-sunken py-1 pr-1 pl-3 text-body-sm text-ink tabular-nums"
                    >
                      {pin}
                      <button
                        type="button"
                        onClick={() => setPincodes((p) => p.filter((x) => x !== pin))}
                        aria-label={ts("seller.settings.removePincode", { pin })}
                        className="inline-flex size-7 items-center justify-center rounded-full text-ink-2 hover:bg-surface hover:text-ink"
                      >
                        <span aria-hidden>×</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-body-sm text-ink-3">{ts("seller.settings.noPincodes")}</p>
              )}
            </div>
          ) : null}

          {mode === "zones" ? (
            zoneOptions.length ? (
              <fieldset>
                <legend className="text-body-sm font-medium text-ink">
                  {ts("seller.settings.localitiesLegend")}{" "}
                  <span className="font-normal text-ink-3">
                    {ts("seller.settings.localitiesChosen", { count: zones.length })}
                  </span>
                </legend>
                <div className="mt-2 grid max-h-72 gap-1 overflow-auto rounded-sm border border-line p-2 sm:grid-cols-2">
                  {zoneOptions.map((name) => (
                    <label
                      key={name}
                      className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xs px-2 text-body-sm text-ink hover:bg-canvas"
                    >
                      <input
                        type="checkbox"
                        checked={zones.includes(name)}
                        onChange={(e) =>
                          setZones((z) =>
                            e.target.checked ? [...z, name] : z.filter((x) => x !== name),
                          )
                        }
                        className="size-5 shrink-0 accent-navy"
                      />
                      {name}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <p className="text-body-sm text-ink-3">
                {ts("seller.settings.localitiesFailed")}
              </p>
            )
          ) : null}
        </fieldset>
      </section>

      <section
        aria-labelledby="hours"
        className="rounded-sm border border-line bg-surface p-5 md:p-6"
      >
        <h2 id="hours" className="text-h3 font-semibold text-ink">
          {ts("seller.settings.openingHours")}
        </h2>
        <ul className="mt-4 flex flex-col divide-y divide-line">
          {WEEK_DAYS.map((d) => {
            const h = settings.openingHours[d] ?? ["08:00", "19:00"];
            return (
              <li key={d} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <label className="flex min-h-11 w-36 items-center gap-3 text-body-sm font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={open[d]}
                    onChange={(e) => setOpen((o) => ({ ...o, [d]: e.target.checked }))}
                    className="size-4 accent-navy"
                  />
                  {DAY[d]}
                </label>
                {open[d] ? (
                  <div className="flex w-full items-center gap-2 text-body-sm text-ink-2 sm:w-auto">
                    <input
                      type="time"
                      name={`${d}-from`}
                      defaultValue={h[0]}
                      aria-label={ts("seller.settings.opensAt", { day: DAY[d] })}
                      className={`${inputClass} min-w-0 flex-1 tabular-nums sm:w-32 sm:flex-none`}
                    />
                    {ts("seller.settings.timeTo")}
                    <input
                      type="time"
                      name={`${d}-to`}
                      defaultValue={h[1]}
                      aria-label={ts("seller.settings.closesAt", { day: DAY[d] })}
                      className={`${inputClass} min-w-0 flex-1 tabular-nums sm:w-32 sm:flex-none`}
                    />
                  </div>
                ) : (
                  <span className="text-body-sm text-ink-3">{ts("seller.shell.closed")}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" loading={busy}>
          {ts("seller.common.saveChanges")}
        </Button>
        <p aria-live="polite" className="text-body-sm">
          {error ? (
            <span className="text-danger">{error}</span>
          ) : saved ? (
            <span className="text-success">{ts("seller.settings.saved")}</span>
          ) : null}
        </p>
      </div>
    </form>
  );
}
