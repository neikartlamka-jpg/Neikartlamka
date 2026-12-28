"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle, FileArrowUp, WarningCircle } from "@phosphor-icons/react";
import type { DeliveryMode, KycDocType, OnboardingState } from "@toumun/contracts";
import { BUSINESS_TYPES, KYC_DOC_TYPES, REQUIRED_KYC_DOCS, SELLER_DISTRICT, SELLER_STATE } from "@toumun/contracts/constants";
import { ts } from "@toumun/i18n/seller";
import { Badge, Button, cn, Field, inputClass, Spinner } from "@toumun/ui-web";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { km } from "@/lib/format";
import { DeliveryAreaFields, deliveryAreaError } from "./delivery-area-fields";
import { uploadFile } from "@/lib/upload";

export interface LocalityOption {
  id: string;
  name: string;
  pincode: string;
}

const STEPS = [
  ts("seller.onboarding.business"),
  ts("seller.onboarding.shop"),
  ts("seller.onboarding.payout"),
  ts("seller.onboarding.documents"),
  ts("seller.onboarding.review"),
] as const;
const BUSINESS_LABEL: Record<(typeof BUSINESS_TYPES)[number], string> = {
  individual: ts("seller.onboarding.businessType.individualNoFirm"),
  proprietorship: ts("seller.onboarding.businessType.proprietorship"),
  partnership: ts("seller.onboarding.businessType.partnership"),
  llp: ts("seller.onboarding.businessType.llp"),
  company: ts("seller.onboarding.businessType.privateLimited"),
};
const DOC: Record<KycDocType, { label: string; why: string }> = {
  pan: { label: ts("seller.onboarding.doc.pan"), why: ts("seller.onboarding.doc.panWhy") },
  shop_photo: {
    label: ts("seller.onboarding.doc.shopPhotoFront"),
    why: ts("seller.onboarding.doc.shopPhotoWhy"),
  },
  address_proof: {
    label: ts("seller.onboarding.doc.addressProof"),
    why: ts("seller.onboarding.doc.addressProofWhy"),
  },
  owner_photo: {
    label: ts("seller.onboarding.doc.ownerPhoto"),
    why: ts("seller.onboarding.doc.ownerPhotoWhy"),
  },
  gst_certificate: {
    label: ts("seller.onboarding.doc.gstCertificate"),
    why: ts("seller.onboarding.doc.gstCertificateWhy"),
  },
  fssai: { label: ts("seller.onboarding.doc.fssai"), why: ts("seller.onboarding.doc.fssaiWhy") },
};
const RADII = [1000, 2000, 3000, 5000, 8000, 10000];
const firstOpenStep = (s: OnboardingState) =>
  !s.business ? 0 : !s.shop ? 1 : !s.payout ? 2 : s.missing.length ? 3 : 4;

function deliveryAreaSummary(s: NonNullable<OnboardingState["shop"]>) {
  if (s.deliveryMode === "pincodes")
    return ts("seller.onboarding.summaryPincodes", { pincodes: s.deliveryPincodes.join(", ") });
  if (s.deliveryMode === "zones")
    return ts("seller.onboarding.summaryZones", { localities: s.deliveryLocalities.join(", ") });
  return ts("seller.onboarding.summaryRadius", { distance: km(s.deliveryRadiusM) });
}

function ErrorBox({ children }: { children: ReactNode }) {
  return children ? (
    <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger">
      {children}
    </p>
  ) : null;
}

export function OnboardingWizard({
  initial,
  localities,
  defaults,
}: {
  initial: OnboardingState;
  localities: LocalityOption[];
  defaults: { name: string; phone: string | null; email?: string | null };
}) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [step, setStep] = useState(() => firstOpenStep(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [method, setMethod] = useState<"bank" | "upi">(initial.payout?.method ?? "upi");
  const [uploading, setUploading] = useState<KycDocType | null>(null);
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(
    initial.shop?.deliveryMode ?? "radius",
  );
  const [deliveryPincodes, setDeliveryPincodes] = useState<string[]>(
    initial.shop?.deliveryPincodes ?? [],
  );
  const [deliveryZones, setDeliveryZones] = useState<string[]>(
    initial.shop?.deliveryLocalities ?? [],
  );

  async function run(fn: () => Promise<OnboardingState>, next: number) {
    setBusy(true);
    setError(null);
    try {
      setState(await fn());
      setStep(next);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function onBusiness(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    const pan = v("pan").toUpperCase();
    if (v("legalName").length < 2) return setError(ts("seller.onboarding.errLegalName"));
    if (!state.business?.panLast4 && !pan) return setError(ts("seller.onboarding.errPan"));
    if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan))
      return setError(ts("seller.onboarding.errPanFormat"));
    if (v("panHolderName").length < 2) return setError(ts("seller.onboarding.errPanHolder"));
    if (!state.termsAccepted && !f.get("agree"))
      return setError(ts("seller.onboarding.errTerms"));
    void run(
      () =>
        clientApi.onboarding.saveBusiness({
          legalName: v("legalName"),
          displayName: v("displayName") || v("legalName"),
          businessType: v("businessType") as (typeof BUSINESS_TYPES)[number],
          pan: pan || undefined,
          panHolderName: v("panHolderName"),
          gstin: v("gstin").toUpperCase() || undefined,
          gstEnrolmentNo: v("gstEnrolmentNo") || undefined,
          acceptTerms: state.termsAccepted ? undefined : true,
          channel: "web",
        }),
      1,
    );
  }

  function onShop(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    const phone = normalizeIndianMobile(v("phone"));
    if (v("name").length < 2) return setError(ts("seller.onboarding.errShopName"));
    if (v("ownerName").length < 2) return setError(ts("seller.onboarding.errOwnerName"));
    if (!phone) return setError(ts("seller.onboarding.errShopPhone"));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v("contactEmail")))
      return setError(ts("seller.onboarding.errEmail"));
    if (v("line1").length < 3) return setError(ts("seller.onboarding.errLine1"));
    if (!v("localityId")) return setError(ts("seller.onboarding.errLocality"));
    const areaError = deliveryAreaError(deliveryMode, deliveryPincodes, deliveryZones);
    if (areaError) return setError(areaError);
    void run(
      () =>
        clientApi.onboarding.saveShop({
          name: v("name"),
          tagline: v("tagline") || undefined,
          ownerName: v("ownerName"),
          phone,
          contactEmail: v("contactEmail").toLowerCase(),
          line1: v("line1"),
          localityId: v("localityId"),
          deliveryRadiusM: Number(v("deliveryRadiusM")),
          prepMinutes: Number(v("prepMinutes")),
          deliveryMode,
          deliveryPincodes: deliveryMode === "pincodes" ? deliveryPincodes : [],
          deliveryLocalities: deliveryMode === "zones" ? deliveryZones : [],
        }),
      2,
    );
  }

  function onPayout(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    if (v("holderName").length < 2) return setError(ts("seller.onboarding.errHolder"));
    if (method === "upi") {
      if (!/^[a-z0-9._-]{2,64}@[a-z]{2,32}$/i.test(v("upiId")))
        return setError(ts("seller.onboarding.errUpi"));
      return void run(
        () =>
          clientApi.onboarding.savePayout({
            method: "upi",
            holderName: v("holderName"),
            upiId: v("upiId").toLowerCase(),
          }),
        3,
      );
    }
    if (!/^\d{9,18}$/.test(v("accountNumber")))
      return setError(ts("seller.onboarding.errAccountDigits"));
    if (v("accountNumber") !== v("accountNumber2"))
      return setError(ts("seller.onboarding.errAccountMatch"));
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v("ifsc"))) return setError(ts("seller.onboarding.errIfsc"));
    void run(
      () =>
        clientApi.onboarding.savePayout({
          method: "bank",
          holderName: v("holderName"),
          accountNumber: v("accountNumber"),
          ifsc: v("ifsc").toUpperCase(),
        }),
      3,
    );
  }

  async function onFile(docType: KycDocType, file: File | undefined) {
    if (!file) return;
    setUploading(docType);
    setError(null);
    try {
      await uploadFile("/upload/kyc", file, { docType });
      setState(await clientApi.onboarding.state({}));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUploading(null);
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.onboarding.submit({});
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const b = state.business;
  const s = state.shop;
  const p = state.payout;
  const reached = firstOpenStep(state);
  const back = (
    <Button
      variant="ghost"
      size="lg"
      disabled={busy}
      onClick={() => {
        setError(null);
        setStep((n) => n - 1);
      }}
    >
      {ts("seller.common.back")}
    </Button>
  );

  return (
    <div>
      <nav aria-label={ts("seller.onboarding.stepsNav")}>
        <ol className="flex gap-1.5">
          {STEPS.map((label, i) => {
            const done = i < reached;
            const canGo = i <= reached && i !== step;
            return (
              <li key={label} className="flex-1">
                <button
                  type="button"
                  disabled={!canGo}
                  aria-current={i === step ? "step" : undefined}
                  onClick={() => {
                    setError(null);
                    setStep(i);
                  }}
                  className="group flex w-full flex-col gap-1.5 text-left disabled:cursor-default"
                >
                  <span
                    className={cn(
                      "h-1 rounded-full",
                      i === step ? "bg-navy" : done ? "bg-ink-3" : "bg-line",
                    )}
                  />
                  <span
                    className={cn(
                      "hidden items-center gap-1 text-caption sm:flex",
                      i === step ? "font-semibold text-navy" : "text-ink-2",
                    )}
                  >
                    {done ? <Check size={12} weight="bold" aria-hidden /> : null}
                    {label}
                    {done ? <span className="sr-only"> {ts("seller.onboarding.doneSr")}</span> : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <p className="mt-4 text-body-sm text-ink-2">
        {ts("seller.onboarding.stepOf", { step: step + 1, total: STEPS.length })}
      </p>

      {step === 0 ? (
        <form key="business" onSubmit={onBusiness} noValidate className="mt-2 flex flex-col gap-5">
          <h2 className="text-h1 font-semibold text-ink">{ts("seller.onboarding.yourBusiness")}</h2>
          <Field
            id="legalName"
            label={ts("seller.onboarding.legalNameLabel")}
            hint={ts("seller.onboarding.legalNameHint")}
          >
            <input
              id="legalName"
              name="legalName"
              defaultValue={b?.legalName ?? defaults.name}
              maxLength={120}
              autoComplete="name"
              aria-describedby="legalName-hint"
              className={inputClass}
            />
          </Field>
          <Field
            id="displayName"
            label={ts("seller.onboarding.displayNameLabel")}
            hint={ts("seller.onboarding.displayNameHint")}
          >
            <input
              id="displayName"
              name="displayName"
              defaultValue={b?.displayName ?? ""}
              maxLength={60}
              aria-describedby="displayName-hint"
              className={inputClass}
            />
          </Field>
          <Field id="businessType" label={ts("seller.onboarding.businessTypeLabel")}>
            <select
              id="businessType"
              name="businessType"
              defaultValue={b?.businessType ?? "individual"}
              className={inputClass}
            >
              {BUSINESS_TYPES.map((t) => (
                <option key={t} value={t}>
                  {BUSINESS_LABEL[t]}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              id="pan"
              label={ts("seller.onboarding.panNumber")}
              hint={
                b?.panLast4
                  ? ts("seller.onboarding.panSavedHint", { last4: b.panLast4 })
                  : ts("seller.onboarding.panKeepHint")
              }
            >
              <input
                id="pan"
                name="pan"
                maxLength={10}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder={b?.panLast4 ? `••••••${b.panLast4}` : "ABCDE1234F"}
                aria-describedby="pan-hint"
                className={`${inputClass} uppercase tabular-nums placeholder:normal-case`}
              />
            </Field>
            <Field id="panHolderName" label={ts("seller.onboarding.panHolderLabel")}>
              <input
                id="panHolderName"
                name="panHolderName"
                defaultValue={b?.panHolderName ?? defaults.name}
                maxLength={120}
                className={inputClass}
              />
            </Field>
            <Field
              id="gstin"
              label={ts("seller.onboarding.gstin")}
              hint={ts("seller.onboarding.gstinHint")}
            >
              <input
                id="gstin"
                name="gstin"
                defaultValue={b?.gstin ?? ""}
                maxLength={15}
                autoCapitalize="characters"
                spellCheck={false}
                aria-describedby="gstin-hint"
                className={`${inputClass} uppercase tabular-nums`}
              />
            </Field>
            <Field
              id="gstEnrolmentNo"
              label={ts("seller.onboarding.gstEnrolment")}
              hint={ts("seller.onboarding.gstEnrolmentHint")}
            >
              <input
                id="gstEnrolmentNo"
                name="gstEnrolmentNo"
                defaultValue={b?.gstEnrolmentNo ?? ""}
                maxLength={30}
                aria-describedby="gstEnrolmentNo-hint"
                className={inputClass}
              />
            </Field>
          </div>
          <label className="flex items-start gap-3 text-body-sm text-ink">
            <input
              type="checkbox"
              name="agree"
              defaultChecked={state.termsAccepted}
              disabled={state.termsAccepted}
              className="mt-0.5 size-5 shrink-0 accent-navy"
            />
            <span>
              {/* The two links sit inside one message; split it around their placeholders. */}
              {ts("seller.onboarding.sellerTermsAgree")
                .split(/(\{terms\}|\{privacy\})/)
                .map((part, i) =>
                  part === "{terms}" || part === "{privacy}" ? (
                    <a
                      key={i}
                      href={`${process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"}/legal/${part === "{terms}" ? "seller-terms" : "privacy"}`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium underline underline-offset-2"
                    >
                      {part === "{terms}"
                        ? ts("seller.onboarding.sellerTerms")
                        : ts("seller.common.privacyPolicy")}
                    </a>
                  ) : (
                    part
                  ),
                )}
            </span>
          </label>
          <ErrorBox>{error}</ErrorBox>
          <div>
            <Button type="submit" size="lg" loading={busy}>
              {ts("seller.onboarding.saveAndContinue")}
            </Button>
          </div>
        </form>
      ) : null}

      {step === 1 ? (
        <form key="shop" onSubmit={onShop} noValidate className="mt-2 flex flex-col gap-5">
          <h2 className="text-h1 font-semibold text-ink">{ts("seller.onboarding.yourShop")}</h2>
          <Field id="name" label={ts("seller.onboarding.shopName")}>
            <input
              id="name"
              name="name"
              defaultValue={s?.name ?? b?.displayName ?? ""}
              maxLength={60}
              className={inputClass}
            />
          </Field>
          <Field
            id="tagline"
            label={ts("seller.onboarding.taglineLabel")}
            hint={ts("seller.onboarding.taglineHint")}
          >
            <input
              id="tagline"
              name="tagline"
              defaultValue={s?.tagline ?? ""}
              maxLength={120}
              aria-describedby="tagline-hint"
              className={inputClass}
            />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="ownerName" label={ts("seller.onboarding.ownerFullName")}>
              <input
                id="ownerName"
                name="ownerName"
                defaultValue={s?.ownerName ?? defaults.name}
                maxLength={60}
                autoComplete="name"
                className={inputClass}
              />
            </Field>
            <Field
              id="phone"
              label={ts("seller.onboarding.shopPhone")}
              hint={ts("seller.onboarding.shopPhoneHint")}
            >
              <input
                id="phone"
                name="phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                defaultValue={(s?.phone ?? defaults.phone ?? "").replace(/^\+91/, "")}
                aria-describedby="phone-hint"
                className={`${inputClass} tabular-nums`}
              />
            </Field>
          </div>
          <Field
            id="contactEmail"
            label={ts("seller.onboarding.emailAddress")}
            hint={ts("seller.onboarding.emailHint")}
          >
            <input
              id="contactEmail"
              name="contactEmail"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              defaultValue={s?.contactEmail ?? defaults.email ?? ""}
              aria-describedby="contactEmail-hint"
              className={inputClass}
            />
          </Field>
          <Field id="line1" label={ts("seller.onboarding.buildingStreet")}>
            <input
              id="line1"
              name="line1"
              defaultValue={s?.line1 ?? ""}
              maxLength={120}
              autoComplete="address-line1"
              className={inputClass}
            />
          </Field>
          <Field
            id="localityId"
            label={ts("seller.onboarding.locality")}
            hint={ts("seller.onboarding.localityHint")}
          >
            <select
              id="localityId"
              name="localityId"
              defaultValue={s?.localityId ?? ""}
              aria-describedby="localityId-hint"
              className={inputClass}
            >
              <option value="" disabled>
                {ts("seller.onboarding.chooseALocality")}
              </option>
              {localities.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}, {l.pincode}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              id="district"
              label={ts("seller.onboarding.district")}
              hint={ts("seller.onboarding.districtHint")}
            >
              <input
                id="district"
                value={SELLER_DISTRICT}
                readOnly
                aria-readonly="true"
                aria-describedby="district-hint"
                className={cn(inputClass, "bg-sunken text-ink-2")}
              />
            </Field>
            <Field id="state" label={ts("seller.onboarding.state")}>
              <input
                id="state"
                value={SELLER_STATE}
                readOnly
                aria-readonly="true"
                className={cn(inputClass, "bg-sunken text-ink-2")}
              />
            </Field>
          </div>
          <DeliveryAreaFields
            mode={deliveryMode}
            onModeChange={setDeliveryMode}
            pincodes={deliveryPincodes}
            onPincodesChange={setDeliveryPincodes}
            zones={deliveryZones}
            onZonesChange={setDeliveryZones}
            zoneOptions={localities.map((l) => l.name)}
            radiusM={s?.deliveryRadiusM ?? 5000}
            radii={RADII}
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              id="prepMinutes"
              label={ts("seller.onboarding.prepLabel")}
              hint={ts("seller.onboarding.prepHint")}
            >
              <input
                id="prepMinutes"
                name="prepMinutes"
                type="number"
                inputMode="numeric"
                min={5}
                max={240}
                step={5}
                defaultValue={s?.prepMinutes ?? 15}
                aria-describedby="prepMinutes-hint"
                className={`${inputClass} tabular-nums`}
              />
            </Field>
          </div>
          <ErrorBox>{error}</ErrorBox>
          <div className="flex gap-2">
            <Button type="submit" size="lg" loading={busy}>
              {ts("seller.onboarding.saveAndContinue")}
            </Button>
            {back}
          </div>
        </form>
      ) : null}

      {step === 2 ? (
        <form key="payout" onSubmit={onPayout} noValidate className="mt-2 flex flex-col gap-5">
          <div>
            <h2 className="text-h1 font-semibold text-ink">{ts("seller.onboarding.whereWePay")}</h2>
            <p className="mt-2 text-body-sm text-ink-2">
              {ts("seller.onboarding.payoutIntro")}
            </p>
          </div>
          <fieldset>
            <legend className="text-body-sm font-medium text-ink">
              {ts("seller.onboarding.payMeBy")}
            </legend>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {(["upi", "bank"] as const).map((m) => (
                <label
                  key={m}
                  className={cn(
                    "flex min-h-12 cursor-pointer items-center gap-3 rounded-sm border px-3 text-body-sm",
                    method === m
                      ? "border-navy bg-navy-subtle font-medium text-navy"
                      : "border-control text-ink hover:border-ink",
                  )}
                >
                  <input
                    type="radio"
                    name="method"
                    value={m}
                    checked={method === m}
                    onChange={() => setMethod(m)}
                    className="size-4 accent-navy"
                  />
                  {m === "upi" ? ts("seller.onboarding.upi") : ts("seller.onboarding.bankAccount")}
                </label>
              ))}
            </div>
          </fieldset>
          <Field id="holderName" label={ts("seller.onboarding.holderName")}>
            <input
              id="holderName"
              name="holderName"
              defaultValue={p?.holderName ?? b?.panHolderName ?? ""}
              maxLength={120}
              className={inputClass}
            />
          </Field>
          {method === "upi" ? (
            <Field
              id="upiId"
              label={ts("seller.onboarding.upiId")}
              hint={ts("seller.onboarding.upiHint")}
            >
              <input
                id="upiId"
                name="upiId"
                defaultValue={p?.upiId ?? ""}
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby="upiId-hint"
                className={inputClass}
              />
            </Field>
          ) : (
            <>
              <Field
                id="accountNumber"
                label={ts("seller.onboarding.accountNumber")}
                hint={
                  p?.accountLast4
                    ? ts("seller.onboarding.accountSavedHint", { last4: p.accountLast4 })
                    : undefined
                }
              >
                <input
                  id="accountNumber"
                  name="accountNumber"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={18}
                  aria-describedby={p?.accountLast4 ? "accountNumber-hint" : undefined}
                  className={`${inputClass} tabular-nums`}
                />
              </Field>
              <Field id="accountNumber2" label={ts("seller.onboarding.accountAgain")}>
                <input
                  id="accountNumber2"
                  name="accountNumber2"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={18}
                  className={`${inputClass} tabular-nums`}
                />
              </Field>
              <Field
                id="ifsc"
                label={ts("seller.onboarding.ifscCode")}
                hint={ts("seller.onboarding.ifscHint")}
              >
                <input
                  id="ifsc"
                  name="ifsc"
                  defaultValue={p?.ifsc ?? ""}
                  maxLength={11}
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-describedby="ifsc-hint"
                  className={`${inputClass} uppercase tabular-nums`}
                />
              </Field>
            </>
          )}
          <ErrorBox>{error}</ErrorBox>
          <div className="flex gap-2">
            <Button type="submit" size="lg" loading={busy}>
              {ts("seller.onboarding.saveAndContinue")}
            </Button>
            {back}
          </div>
        </form>
      ) : null}

      {step === 3 ? (
        <div className="mt-2 flex flex-col gap-5">
          <div>
            <h2 className="text-h1 font-semibold text-ink">{ts("seller.onboarding.documents")}</h2>
            <p className="mt-2 text-body-sm text-ink-2">
              {ts("seller.onboarding.docsIntro")}
            </p>
          </div>
          <ul className="flex flex-col gap-3">
            {KYC_DOC_TYPES.map((t) => {
              const have = state.docs.find((d) => d.docType === t);
              const required = (REQUIRED_KYC_DOCS as readonly string[]).includes(t);
              return (
                <li
                  key={t}
                  className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-sm border border-line bg-surface p-4"
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2 text-body-sm font-semibold text-ink">
                      {DOC[t].label}
                      {required ? null : <span className="font-normal text-ink-3">{ts("seller.onboarding.optional")}</span>}
                      {have ? (
                        have.status === "rejected" ? (
                          <Badge tone="danger">{ts("seller.onboarding.sendNewOne")}</Badge>
                        ) : (
                          <Badge tone="success">
                            <CheckCircle size={14} weight="fill" aria-hidden />{" "}
                            {ts("seller.onboarding.received")}
                          </Badge>
                        )
                      ) : null}
                    </p>
                    <p className="mt-1 text-caption text-ink-2">
                      {have?.rejectReason ?? DOC[t].why}
                    </p>
                  </div>
                  <label
                    className={cn(
                      "inline-flex h-11 cursor-pointer items-center gap-2 rounded-sm border border-control bg-surface px-4 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-info",
                      uploading && "pointer-events-none opacity-50",
                    )}
                  >
                    {uploading === t ? <Spinner /> : <FileArrowUp size={18} aria-hidden />}
                    {uploading === t
                      ? ts("seller.onboarding.uploading")
                      : have
                        ? ts("seller.onboarding.replace")
                        : ts("seller.onboarding.chooseFile")}
                    <span className="sr-only">
                      {" "}
                      {ts("seller.onboarding.forDoc", { doc: DOC[t].label })}
                    </span>
                    <input
                      type="file"
                      accept={
                        t === "shop_photo" || t === "owner_photo"
                          ? "image/jpeg,image/png,image/webp"
                          : "image/jpeg,image/png,image/webp,application/pdf"
                      }
                      className="sr-only"
                      disabled={uploading !== null}
                      onChange={(e) => {
                        void onFile(t, e.currentTarget.files?.[0]);
                        e.currentTarget.value = "";
                      }}
                    />
                  </label>
                </li>
              );
            })}
          </ul>
          <ErrorBox>{error}</ErrorBox>
          <div className="flex gap-2">
            <Button
              size="lg"
              disabled={uploading !== null}
              onClick={() => {
                const need = REQUIRED_KYC_DOCS.filter(
                  (d) => !state.docs.some((x) => x.docType === d && x.status !== "rejected"),
                );
                if (need.length)
                  return setError(
                    ts("seller.onboarding.stillNeeded", {
                      items: need.map((d) => DOC[d].label).join(", "),
                    }),
                  );
                setError(null);
                setStep(4);
              }}
            >
              {ts("seller.common.continue")}
            </Button>
            {back}
          </div>
        </div>
      ) : null}

      {step === 4 ? (
        <div className="mt-2 flex flex-col gap-5">
          <div>
            <h2 className="text-h1 font-semibold text-ink">{ts("seller.onboarding.checkAndSend")}</h2>
            <p className="mt-2 text-body-sm text-ink-2">
              {ts("seller.onboarding.reviewIntro")}
            </p>
          </div>
          <dl className="divide-y divide-line rounded-sm border border-line bg-surface text-body-sm">
            {[
              [
                ts("seller.onboarding.business"),
                b
                  ? ts(
                      b.gstin
                        ? "seller.onboarding.summaryBusinessGst"
                        : "seller.onboarding.summaryBusiness",
                      {
                        legalName: b.legalName,
                        type: BUSINESS_LABEL[b.businessType],
                        panLast4: b.panLast4 ?? "—",
                        gstin: b.gstin ?? "",
                      },
                    )
                  : null,
                0,
              ],
              [
                ts("seller.onboarding.shop"),
                s
                  ? ts("seller.onboarding.summaryShop", {
                      name: s.name,
                      owner: s.ownerName,
                      email: s.contactEmail ?? ts("seller.onboarding.noEmail"),
                      line1: s.line1,
                      locality: s.locality,
                      district: s.district,
                      state: s.state,
                      pincode: s.pincode,
                      area: deliveryAreaSummary(s),
                    })
                  : null,
                1,
              ],
              [
                ts("seller.onboarding.payout"),
                p
                  ? p.method === "upi"
                    ? ts("seller.onboarding.summaryUpi", { upiId: p.upiId ?? "" })
                    : ts("seller.onboarding.summaryBank", {
                        last4: p.accountLast4 ?? "",
                        ifsc: p.ifsc ?? "",
                      })
                  : null,
                2,
              ],
              [
                ts("seller.onboarding.documents"),
                ts("seller.onboarding.docsUploaded", { count: state.docs.length }),
                3,
              ],
            ].map(([label, value, to]) => (
              <div key={label as string} className="flex items-start gap-4 px-4 py-3">
                <dt className="w-24 shrink-0 text-ink-2">{label}</dt>
                <dd className="min-w-0 flex-1 text-ink">
                  {value ?? <span className="text-danger">{ts("seller.onboarding.notFilled")}</span>}
                </dd>
                <button
                  type="button"
                  onClick={() => setStep(to as number)}
                  className="shrink-0 rounded-sm px-1 font-medium text-ink underline underline-offset-2 hover:no-underline"
                >
                  {ts("seller.common.edit")}
                  <span className="sr-only"> {label}</span>
                </button>
              </div>
            ))}
          </dl>
          {p?.addedByStaff ? (
            <p className="flex items-start gap-2.5 rounded-sm bg-warning-subtle p-4 text-body-sm text-ink">
              <WarningCircle size={20} aria-hidden className="mt-px shrink-0 text-warning" />
              {ts("seller.onboarding.payoutByStaff")}
            </p>
          ) : null}
          {state.missing.length ? (
            <p className="flex items-start gap-2.5 rounded-sm bg-warning-subtle p-4 text-body-sm text-warning">
              <WarningCircle size={20} aria-hidden className="mt-px shrink-0" />
              {ts("seller.onboarding.stillNeeded", { items: state.missing.join(", ") })}
            </p>
          ) : null}
          <ErrorBox>{error}</ErrorBox>
          <div className="flex gap-2">
            <Button size="lg" loading={busy} disabled={state.missing.length > 0} onClick={submit}>
              {ts("seller.onboarding.sendForReview")}
            </Button>
            {back}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Development only: stands in for the admin approving the application (the admin panel comes in phase 2). */
export function DevApprove() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-6 rounded-sm border border-dashed border-control p-4">
      <p className="text-body-sm text-ink-2">
        Development build: there is no admin panel yet, so you can approve this application yourself
        to try the dashboard.
      </p>
      <Button
        className="mt-3"
        variant="secondary"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const r = await fetch(`${API_URL}/dev/approve-my-shop`, {
              method: "POST",
              credentials: "include",
            });
            if (!r.ok)
              throw new Error(
                ((await r.json().catch(() => ({}))) as { message?: string }).message ??
                  "Couldn't approve.",
              );
            router.replace("/");
            router.refresh();
          } catch (e) {
            setError(errorMessage(e));
            setBusy(false);
          }
        }}
      >
        Approve my shop (development)
      </Button>
      {error ? (
        <p role="alert" className="mt-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
