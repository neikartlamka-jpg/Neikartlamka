"use client";

import { useState, type FormEvent } from "react";
import type { Address } from "@toumun/contracts";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { clientApi, errorMessage } from "@/lib/client-api";
import { bareLandmark } from "@/lib/format";
import { useT } from "@toumun/i18n/react";

export interface LocalityOption {
  id: string;
  name: string;
  pincode: string;
  serviceable: boolean;
}

/** Saved labels stay in English (the API stores them); only the chip text is translated. */
const LABELS = [
  ["Home", "web.account.address.label.home"],
  ["Work", "web.account.address.label.work"],
  ["Other", "web.account.address.label.other"],
] as const;

type Errors = Partial<
  Record<"name" | "phone" | "line1" | "landmark" | "localityId" | "form", string>
>;

/** New delivery address. Locality comes from a fixed list so every address has a real map point. */
export function AddressForm({
  localities,
  defaults,
  onSaved,
  onCancel,
}: {
  localities: LocalityOption[];
  defaults?: { name?: string; phone?: string | null };
  onSaved: (a: Address) => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState("Home");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") ?? "").trim();
    const phone = normalizeIndianMobile(String(f.get("phone") ?? ""));
    const line1 = String(f.get("line1") ?? "").trim();
    const landmark = String(f.get("landmark") ?? "").trim();
    const localityId = String(f.get("localityId") ?? "");
    const next: Errors = {};
    if (name.length < 2) next.name = t("web.account.address.nameError");
    if (!phone) next.phone = t("web.account.address.phoneError");
    if (line1.length < 3) next.line1 = t("web.account.address.line1Error");
    if (landmark.length < 3) next.landmark = t("web.account.address.landmarkError");
    if (!localityId) next.localityId = t("web.account.address.localityError");
    setErrors(next);
    if (Object.keys(next).length) {
      e.currentTarget.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    setBusy(true);
    try {
      const a = await clientApi.account.addAddress({
        label,
        name,
        phone: phone!,
        line1,
        line2: String(f.get("line2") ?? "").trim() || undefined,
        landmark,
        localityId,
        makeDefault: true,
      });
      onSaved(a);
    } catch (err) {
      setErrors({ form: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  const inv = (k: keyof Errors) =>
    errors[k] ? { "aria-invalid": true as const, "aria-describedby": `${k}-error` } : {};

  return (
    <form onSubmit={submit} noValidate className="grid gap-5 sm:grid-cols-2">
      <Field id="name" label={t("web.account.address.name")} error={errors.name}>
        <input
          id="name"
          name="name"
          autoComplete="name"
          defaultValue={defaults?.name ?? ""}
          maxLength={60}
          className={inputClass}
          {...inv("name")}
        />
      </Field>
      <Field
        id="phone"
        label={t("web.account.address.phone")}
        hint={t("web.account.address.phoneHint")}
        error={errors.phone}
      >
        <input
          id="phone"
          name="phone"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          defaultValue={defaults?.phone?.replace(/^\+91/, "") ?? ""}
          maxLength={14}
          className={`${inputClass} tabular-nums`}
          {...inv("phone")}
        />
      </Field>
      <Field
        id="line1"
        label={t("web.account.address.line1")}
        error={errors.line1}
        className="sm:col-span-2"
      >
        <input
          id="line1"
          name="line1"
          autoComplete="address-line1"
          maxLength={120}
          className={inputClass}
          {...inv("line1")}
        />
      </Field>
      <Field id="line2" label={t("web.account.address.line2")}>
        <input
          id="line2"
          name="line2"
          autoComplete="address-line2"
          maxLength={120}
          className={inputClass}
        />
      </Field>
      <Field
        id="landmark"
        label={t("web.account.address.landmark")}
        hint={t("web.account.address.landmarkHint")}
        error={errors.landmark}
      >
        <input
          id="landmark"
          name="landmark"
          required
          minLength={3}
          maxLength={120}
          className={inputClass}
          {...inv("landmark")}
        />
      </Field>
      <Field
        id="localityId"
        label={t("web.account.address.locality")}
        error={errors.localityId}
        className="sm:col-span-2"
      >
        <select
          id="localityId"
          name="localityId"
          defaultValue=""
          className={`${inputClass} appearance-auto`}
          {...inv("localityId")}
        >
          <option value="" disabled>
            {t("web.account.address.chooseLocality")}
          </option>
          {localities.map((l) => (
            <option key={l.id} value={l.id} disabled={!l.serviceable}>
              {l.name} · {l.pincode}
              {l.serviceable ? "" : ` ${t("web.account.address.notYetDelivering")}`}
            </option>
          ))}
        </select>
      </Field>
      <fieldset className="sm:col-span-2">
        <legend className="text-body-sm font-medium text-ink">
          {t("web.account.address.saveAs")}
        </legend>
        <div className="mt-2 flex gap-2">
          {LABELS.map(([l, key]) => (
            <label key={l} className="cursor-pointer">
              <input
                type="radio"
                name="label"
                value={l}
                checked={label === l}
                onChange={() => setLabel(l)}
                className="peer sr-only"
              />
              <span className="inline-flex h-9 items-center rounded-full border border-control px-4 text-body-sm text-ink-2 peer-checked:border-ink peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-navy">
                {t(key)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {errors.form ? (
        <p
          role="alert"
          className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger sm:col-span-2"
        >
          {errors.form}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <Button type="submit" size="lg" loading={busy}>
          {t("web.account.address.save")}
        </Button>
        {onCancel ? (
          <Button variant="ghost" size="lg" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

export function AddressText({
  a,
}: {
  a: Pick<
    Address,
    "name" | "phone" | "line1" | "line2" | "landmark" | "locality" | "city" | "pincode"
  >;
}) {
  const t = useT();
  return (
    <>
      <span className="block font-medium text-ink">{a.name}</span>
      <span className="block text-ink-2">
        {[
          a.line1,
          a.line2,
          a.landmark ? t("web.account.address.near", { landmark: bareLandmark(a.landmark) }) : null,
        ]
          .filter(Boolean)
          .join(", ")}
      </span>
      <span className="block text-ink-2">
        {a.locality}, {a.city} {a.pincode}
      </span>
      <span className="block text-ink-3 tabular-nums">
        {a.phone.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2")}
      </span>
    </>
  );
}
