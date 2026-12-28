"use client";

import { useState } from "react";
import { Button } from "./button";
import { Field, inputClass } from "./field";

export type DeliveryAreaMode = "radius" | "pincodes" | "zones";

/** Every word the delivery-area fields show; each app passes its own translated copy. */
export interface DeliveryAreaLabels {
  legend: string;
  note: string;
  modes: Record<DeliveryAreaMode, { label: string; note: string }>;
  howFar: string;
  /** "Up to 5 km" for one radius option. */
  upTo: (distance: string) => string;
  addPincode: string;
  addPincodeHint: string;
  add: string;
  pinFormat: string;
  pincodesList: string;
  removePincode: (pin: string) => string;
  noPincodes: string;
  localitiesYouDeliver: string;
  chosenCount: (count: number) => string;
  localityListFailed: string;
}

const MODE_ORDER: DeliveryAreaMode[] = ["radius", "pincodes", "zones"];

/**
 * "Where you deliver": a distance, chosen pincodes or chosen localities (phase1plan.md, onboarding step 4).
 * Shared by the seller website's onboarding and the admin's "Register a seller", so both offer the same choices.
 * The distance select posts as `deliveryRadiusM`; when another mode is chosen the distance is kept in a hidden
 * field (it is still the fallback before an address is known). `onRadiusChange` is for forms that don't post.
 * The checks before saving are `deliveryAreaProblem` in @toumun/domain.
 */
export function DeliveryAreaFields({
  labels,
  formatDistance,
  mode,
  onModeChange,
  pincodes,
  onPincodesChange,
  zones,
  onZonesChange,
  zoneOptions,
  radiusM,
  onRadiusChange,
  radii,
  maxPincodes = 50,
  error,
}: {
  labels: DeliveryAreaLabels;
  /** 5000 → "5 km". */
  formatDistance: (metres: number) => string;
  mode: DeliveryAreaMode;
  onModeChange: (m: DeliveryAreaMode) => void;
  pincodes: string[];
  onPincodesChange: (p: string[]) => void;
  zones: string[];
  onZonesChange: (z: string[]) => void;
  /** Locality names customers pick at checkout. */
  zoneOptions: string[];
  radiusM: number;
  onRadiusChange?: (m: number) => void;
  radii: readonly number[];
  maxPincodes?: number;
  /** Shown under the fields (e.g. "Add at least one pincode"), with id `delivery-area-error`. */
  error?: string | null;
}) {
  const [radius, setRadius] = useState(radiusM);
  const [pinDraft, setPinDraft] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const options = [...new Set([...zoneOptions, ...zones])].sort((a, b) => a.localeCompare(b));
  const radiusList = radii.includes(radius) ? radii : [...radii, radius].sort((a, b) => a - b);

  function addPincode() {
    const pin = pinDraft.replace(/\s/g, "");
    if (!/^[1-9]\d{5}$/.test(pin)) return setPinError(labels.pinFormat);
    setPinError(null);
    setPinDraft("");
    if (!pincodes.includes(pin)) onPincodesChange([...pincodes, pin]);
  }

  return (
    <fieldset
      className="flex flex-col gap-4"
      aria-describedby={error ? "delivery-area-error" : undefined}
    >
      <legend className="text-body-sm font-semibold text-ink">{labels.legend}</legend>
      <p className="-mt-1 text-body-sm text-ink-2">{labels.note}</p>
      <div className="flex flex-col gap-2">
        {MODE_ORDER.map((value) => (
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
              onChange={() => onModeChange(value)}
              className="row-span-2 mt-0.5 size-5 shrink-0 accent-navy"
            />
            {labels.modes[value].label}
            <span className="font-normal col-start-2 text-caption text-ink-3">
              {labels.modes[value].note}
            </span>
          </label>
        ))}
      </div>

      {mode === "radius" ? (
        <Field id="deliveryRadiusM" label={labels.howFar}>
          <select
            id="deliveryRadiusM"
            name="deliveryRadiusM"
            value={radius}
            onChange={(e) => {
              setRadius(Number(e.target.value));
              onRadiusChange?.(Number(e.target.value));
            }}
            className={inputClass}
          >
            {radiusList.map((r) => (
              <option key={r} value={r}>
                {labels.upTo(formatDistance(r))}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <input type="hidden" name="deliveryRadiusM" value={radius} />
      )}

      {mode === "pincodes" ? (
        <div className="flex flex-col gap-2">
          <Field
            id="pincode-add"
            label={labels.addPincode}
            error={pinError ?? undefined}
            hint={labels.addPincodeHint}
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
                disabled={pincodes.length >= maxPincodes}
              >
                {labels.add}
              </Button>
            </div>
          </Field>
          {pincodes.length ? (
            <ul className="flex flex-wrap gap-2" aria-label={labels.pincodesList}>
              {pincodes.map((pin) => (
                <li
                  key={pin}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-sunken py-1 pr-1 pl-3 text-body-sm text-ink tabular-nums"
                >
                  {pin}
                  <button
                    type="button"
                    onClick={() => onPincodesChange(pincodes.filter((x) => x !== pin))}
                    aria-label={labels.removePincode(pin)}
                    className="inline-flex size-7 items-center justify-center rounded-full text-ink-2 hover:bg-surface hover:text-ink"
                  >
                    <span aria-hidden>×</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body-sm text-ink-3">{labels.noPincodes}</p>
          )}
        </div>
      ) : null}

      {mode === "zones" ? (
        options.length ? (
          <fieldset>
            <legend className="text-body-sm font-medium text-ink">
              {labels.localitiesYouDeliver}{" "}
              <span className="font-normal text-ink-3">{labels.chosenCount(zones.length)}</span>
            </legend>
            <div className="mt-2 grid max-h-72 gap-1 overflow-auto rounded-sm border border-line p-2 sm:grid-cols-2">
              {options.map((name, i) => (
                <label
                  key={name}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xs px-2 text-body-sm text-ink hover:bg-canvas"
                >
                  <input
                    type="checkbox"
                    id={i === 0 ? "delivery-zone-first" : undefined}
                    checked={zones.includes(name)}
                    onChange={(e) =>
                      onZonesChange(
                        e.target.checked ? [...zones, name] : zones.filter((x) => x !== name),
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
          <p className="text-body-sm text-ink-3">{labels.localityListFailed}</p>
        )
      ) : null}

      {error ? (
        <p id="delivery-area-error" role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
