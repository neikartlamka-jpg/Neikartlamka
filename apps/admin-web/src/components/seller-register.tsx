"use client";

/**
 * "Register a seller" (phase2plan.md 4.2): staff fill in an application for a shopkeeper, step by step
 * (owner → business → shop → payout → review & create), the same fields and rules as the seller website's
 * onboarding wizard. Then they upload the papers for the new application (/upload/kyc?sellerId=…), each shown
 * in a MediaFrame. The shopkeeper later signs in with their phone, checks the details, accepts the seller terms
 * and sends it; only then does it reach the approval queue.
 *
 * Bank numbers are never logged, kept in the URL or autofilled: plain text inputs, numeric keyboard, autocomplete off.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Check,
  CheckCircle,
  FileArrowUp,
  PencilSimple,
  SignIn,
  WarningCircle,
} from "@phosphor-icons/react";
import type { RegisterSellerInput } from "@toumun/contracts";
import { BUSINESS_TYPES, SELLER_DISTRICT, SELLER_STATE } from "@toumun/contracts/constants";
import { deliveryAreaProblem, DELIVERY_RADII_M } from "@toumun/domain";
import { Button, buttonClass, cn, inputClass } from "@toumun/ui-web";
import {
  DeliveryAreaFields,
  type DeliveryAreaLabels,
  type DeliveryAreaMode,
} from "@toumun/ui-web/delivery-area";
import { withBase } from "@/lib/base-path";
import { API_URL, clientApi, errorMessage } from "@/lib/client-api";
import { phone } from "@/lib/format";
import { DOC_LABEL } from "@/lib/kyc-docs";
import { FieldHint } from "./field-hint";
import { MediaFrame } from "./media-frame";
import { BUSINESS_LABEL } from "./seller-shared";

export interface LocalityOption {
  id: string;
  name: string;
  pincode: string;
}
type DocType = "pan" | "shop_photo" | "owner_photo" | "address_proof" | "gst_certificate" | "fssai";
interface ExistingDoc {
  id: string;
  docType: string;
  kind: "pdf" | "image";
  status: string;
}

const STEPS = [
  ta("admin.sel.reg.step.owner"),
  ta("admin.sel.reg.step.business"),
  ta("admin.sel.reg.step.shop"),
  ta("admin.sel.reg.step.payout"),
  ta("admin.sel.reg.step.review"),
  ta("admin.sel.reg.step.papers"),
];
const PAPERS = 5;
const DOCS: { type: DocType; required: boolean; photoOnly: boolean; why: string }[] = [
  { type: "pan", required: true, photoOnly: false, why: ta("admin.sel.reg.doc.panWhy") },
  { type: "shop_photo", required: true, photoOnly: true, why: ta("admin.sel.reg.doc.shopWhy") },
  { type: "owner_photo", required: true, photoOnly: true, why: ta("admin.sel.reg.doc.ownerWhy") },
  {
    type: "address_proof",
    required: true,
    photoOnly: false,
    why: ta("admin.sel.reg.doc.addressWhy"),
  },
  {
    type: "gst_certificate",
    required: false,
    photoOnly: false,
    why: ta("admin.sel.reg.doc.gstWhy"),
  },
  { type: "fssai", required: false, photoOnly: false, why: ta("admin.sel.reg.doc.fssaiWhy") },
];
/** The same choices as the seller website's onboarding (shared fields in @toumun/ui-web/delivery-area). */
const AREA_LABELS: DeliveryAreaLabels = {
  legend: ta("admin.sel.reg.area.legend"),
  note: ta("admin.sel.reg.area.note"),
  modes: {
    radius: { label: ta("admin.sel.reg.area.radius"), note: ta("admin.sel.reg.area.radiusNote") },
    pincodes: {
      label: ta("admin.sel.reg.area.pincodes"),
      note: ta("admin.sel.reg.area.pincodesNote"),
    },
    zones: { label: ta("admin.sel.reg.area.zones"), note: ta("admin.sel.reg.area.zonesNote") },
  },
  howFar: ta("admin.sel.reg.area.howFar"),
  upTo: (distance) => ta("admin.sel.reg.area.upTo", { distance }),
  addPincode: ta("admin.sel.reg.area.addPincode"),
  addPincodeHint: ta("admin.sel.reg.area.addPincodeHint"),
  add: ta("admin.sel.reg.area.add"),
  pinFormat: ta("admin.sel.reg.area.pinFormat"),
  pincodesList: ta("admin.sel.reg.area.pincodesList"),
  removePincode: (pin) => ta("admin.sel.reg.area.removePincode", { pin }),
  noPincodes: ta("admin.sel.reg.area.noPincodes"),
  localitiesYouDeliver: ta("admin.sel.reg.area.localities"),
  chosenCount: (count) => ta("admin.sel.reg.area.chosenCount", { count }),
  localityListFailed: ta("admin.sel.reg.area.noLocalities"),
};
const km = (m: number) => ta("admin.sellers.detail.km", { km: Number((m / 1000).toFixed(1)) });

interface Area {
  mode: DeliveryAreaMode;
  pincodes: string[];
  zones: string[];
}

/** What is missing from the delivery area, or null. */
function areaError(a: Area): string | null {
  const problem = deliveryAreaProblem(a.mode, a.pincodes, a.zones);
  if (problem === "noPincode") return ta("admin.sel.reg.area.errNoPincode");
  if (problem === "noZone") return ta("admin.sel.reg.area.errNoZone");
  return null;
}

function areaSummary(a: Area, radiusM: number): string {
  if (a.mode === "pincodes")
    return ta("admin.sel.reg.area.summaryPincodes", { pincodes: a.pincodes.join(", ") });
  if (a.mode === "zones")
    return ta("admin.sel.reg.area.summaryZones", { localities: a.zones.join(", ") });
  return ta("admin.sel.reg.area.summaryRadius", { distance: km(radiusM) });
}
const MAX_BYTES = 5 * 1024 * 1024;

const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const UPI = /^[a-z0-9._-]{2,64}@[a-z]{2,32}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "98000 00101", "+91 9800000101", "09800000101" → "+919800000101"; null when it isn't a mobile number. */
function mobile(raw: string): string | null {
  const d = raw.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

const EMPTY = {
  ownerPhone: "",
  ownerName: "",
  note: "",
  legalName: "",
  displayName: "",
  businessType: "individual" as (typeof BUSINESS_TYPES)[number],
  pan: "",
  panHolderName: "",
  gstin: "",
  gstEnrolmentNo: "",
  shopName: "",
  tagline: "",
  shopOwnerName: "",
  shopPhone: "",
  contactEmail: "",
  line1: "",
  localityId: "",
  deliveryRadiusM: "5000",
  prepMinutes: "15",
  method: "upi" as "upi" | "bank",
  holderName: "",
  upiId: "",
  accountNumber: "",
  accountNumber2: "",
  ifsc: "",
};
type Values = typeof EMPTY;
type Key = keyof Values;
type Errors = Partial<Record<Key, string>>;

function validate(step: number, v: Values): Errors {
  const e: Errors = {};
  const len = (k: Key, min: number) => v[k].trim().length >= min;
  if (step === 0) {
    if (!mobile(v.ownerPhone)) e.ownerPhone = ta("admin.sel.reg.err.phone");
    if (!len("ownerName", 2)) e.ownerName = ta("admin.sel.reg.err.ownerName");
  }
  if (step === 1) {
    const pan = v.pan.trim().toUpperCase();
    const gstin = v.gstin.trim().toUpperCase();
    if (!len("legalName", 2)) e.legalName = ta("admin.sel.reg.err.legalName");
    if (v.displayName.trim() && !len("displayName", 2))
      e.displayName = ta("admin.sel.reg.err.displayName");
    if (!pan) e.pan = ta("admin.sel.reg.err.panMissing");
    else if (!PAN.test(pan)) e.pan = ta("admin.sel.reg.err.pan");
    if (!len("panHolderName", 2)) e.panHolderName = ta("admin.sel.reg.err.panHolder");
    if (gstin && !GSTIN.test(gstin)) e.gstin = ta("admin.sel.reg.err.gstin");
    else if (gstin && PAN.test(pan) && gstin.slice(2, 12) !== pan)
      e.gstin = ta("admin.sel.reg.err.gstinPan");
    const enrol = v.gstEnrolmentNo.trim();
    if (enrol && (enrol.length < 6 || enrol.length > 30))
      e.gstEnrolmentNo = ta("admin.sel.reg.err.enrolment");
  }
  if (step === 2) {
    if (!len("shopName", 2)) e.shopName = ta("admin.sel.reg.err.shopName");
    if (!len("shopOwnerName", 2)) e.shopOwnerName = ta("admin.sel.reg.err.ownerName");
    if (!mobile(v.shopPhone)) e.shopPhone = ta("admin.sel.reg.err.phone");
    if (!EMAIL.test(v.contactEmail.trim())) e.contactEmail = ta("admin.sel.reg.err.email");
    if (!len("line1", 3)) e.line1 = ta("admin.sel.reg.err.line1");
    if (!v.localityId) e.localityId = ta("admin.sel.reg.err.locality");
    const prep = Number(v.prepMinutes);
    if (!Number.isInteger(prep) || prep < 5 || prep > 240)
      e.prepMinutes = ta("admin.sel.reg.err.prep");
  }
  if (step === 3) {
    if (!len("holderName", 2)) e.holderName = ta("admin.sel.reg.err.holder");
    if (v.method === "upi") {
      if (!UPI.test(v.upiId.trim().toLowerCase())) e.upiId = ta("admin.sel.reg.err.upi");
    } else {
      if (!/^\d{9,18}$/.test(v.accountNumber)) e.accountNumber = ta("admin.sel.reg.err.account");
      else if (v.accountNumber !== v.accountNumber2)
        e.accountNumber2 = ta("admin.sel.reg.err.accountMatch");
      if (!IFSC.test(v.ifsc.trim().toUpperCase())) e.ifsc = ta("admin.sel.reg.err.ifsc");
    }
  }
  return e;
}

function toInput(v: Values, area: Area): RegisterSellerInput {
  const opt = (s: string) => s.trim() || undefined;
  return {
    ownerPhone: mobile(v.ownerPhone)!,
    ownerName: v.ownerName.trim(),
    note: opt(v.note),
    business: {
      legalName: v.legalName.trim(),
      displayName: v.displayName.trim() || v.legalName.trim(),
      businessType: v.businessType,
      pan: v.pan.trim().toUpperCase(),
      panHolderName: v.panHolderName.trim(),
      gstin: opt(v.gstin.toUpperCase()),
      gstEnrolmentNo: opt(v.gstEnrolmentNo),
    },
    shop: {
      name: v.shopName.trim(),
      tagline: opt(v.tagline),
      ownerName: v.shopOwnerName.trim(),
      phone: mobile(v.shopPhone)!,
      contactEmail: v.contactEmail.trim().toLowerCase(),
      line1: v.line1.trim(),
      localityId: v.localityId,
      deliveryRadiusM: Number(v.deliveryRadiusM),
      prepMinutes: Number(v.prepMinutes),
      deliveryMode: area.mode,
      deliveryPincodes: area.mode === "pincodes" ? area.pincodes : [],
      deliveryLocalities: area.mode === "zones" ? area.zones : [],
    },
    payout:
      v.method === "upi"
        ? { method: "upi", holderName: v.holderName.trim(), upiId: v.upiId.trim().toLowerCase() }
        : {
            method: "bank",
            holderName: v.holderName.trim(),
            accountNumber: v.accountNumber,
            ifsc: v.ifsc.trim().toUpperCase(),
          },
  } as RegisterSellerInput;
}

/* Fields ----------------------------------------------------------------------------------------------- */

function FieldRow({
  id,
  label,
  optional,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  error?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {label}
        {optional ? (
          <span className="font-normal text-ink-3"> {ta("admin.common.optional")}</span>
        ) : null}
      </label>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <FieldHint id={`${id}-error`} tone="error">
          {error}
        </FieldHint>
      ) : null}
      {hint ? <FieldHint id={`${id}-hint`}>{hint}</FieldHint> : null}
    </div>
  );
}

/* Component -------------------------------------------------------------------------------------------- */

export function SellerRegister({
  localities,
  existing,
}: {
  localities: LocalityOption[];
  /** Open at "Upload papers" for an application that already exists. */
  existing?: {
    sellerId: string;
    shop: string;
    phone: string | null;
    canUpload: boolean;
    docs: ExistingDoc[];
  };
}) {
  const uid = useId();
  const [step, setStep] = useState(existing ? PAPERS : 0);
  const [reached, setReached] = useState(existing ? PAPERS : 0);
  const [v, setV] = useState<Values>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [area, setArea] = useState<Area>({ mode: "radius", pincodes: [], zones: [] });
  const [areaProblem, setAreaProblem] = useState<string | null>(null);
  const changeArea = (patch: Partial<Area>) => {
    setArea((a) => ({ ...a, ...patch }));
    setAreaProblem(null);
  };
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ sellerId: string; createdAccount: boolean } | null>(
    existing ? { sellerId: existing.sellerId, createdAccount: false } : null,
  );
  const [finished, setFinished] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(`${step}|${finished}`);

  // Move focus to the new step's heading when the step changes (not on first load).
  useEffect(() => {
    const now = `${step}|${finished}`;
    if (shown.current === now) return;
    shown.current = now;
    heading.current?.focus();
  }, [step, finished]);

  const f = (k: Key) => `${uid}-${k}`;
  const set = (k: Key, value: string) => {
    setV((cur) => ({ ...cur, [k]: value }));
    if (errors[k]) setErrors(({ [k]: _drop, ...rest }) => rest);
  };
  const described = (k: Key, hint = false) =>
    [errors[k] ? `${f(k)}-error` : null, hint ? `${f(k)}-hint` : null].filter(Boolean).join(" ") ||
    undefined;
  const text = (
    k: Key,
    props: React.InputHTMLAttributes<HTMLInputElement> & { hint?: boolean } = {},
  ) => {
    const { hint, className, ...rest } = props;
    return (
      <input
        id={f(k)}
        name={k}
        value={v[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={errors[k] ? true : undefined}
        aria-describedby={described(k, hint)}
        className={cn(inputClass, className)}
        {...rest}
      />
    );
  };

  function next() {
    const e = validate(step, v);
    setErrors(e);
    const bad = Object.keys(e)[0] as Key | undefined;
    if (bad) {
      document.getElementById(f(bad))?.focus();
      return;
    }
    if (step === 2 && !checkArea()) return;
    // Sensible defaults for the next step, from what was typed so far.
    if (step === 0)
      setV((c) => ({
        ...c,
        panHolderName: c.panHolderName || c.ownerName.trim(),
        shopOwnerName: c.shopOwnerName || c.ownerName.trim(),
        shopPhone: c.shopPhone || c.ownerPhone,
      }));
    if (step === 1)
      setV((c) => ({
        ...c,
        shopName: c.shopName || c.displayName.trim() || c.legalName.trim(),
        holderName: c.holderName || c.panHolderName.trim(),
      }));
    setStep(step + 1);
    setReached((r) => Math.max(r, step + 1));
    window.scrollTo({ top: 0 });
  }

  /** Shows what is missing from the delivery area and moves focus there; true when it is fine. */
  function checkArea(): boolean {
    const problem = areaError(area);
    setAreaProblem(problem);
    if (problem)
      requestAnimationFrame(() =>
        document
          .getElementById(area.mode === "pincodes" ? "pincode-add" : "delivery-zone-first")
          ?.focus(),
      );
    return !problem;
  }

  async function create() {
    for (let s = 0; s < 4; s++) {
      const e = validate(s, v);
      if (Object.keys(e).length) {
        setErrors(e);
        setStep(s);
        return;
      }
    }
    if (areaError(area)) {
      setStep(2);
      checkArea();
      return;
    }
    setBusy(true);
    setServerError(null);
    try {
      const r = await clientApi.admin.sellerAdmin.register(toInput(v, area));
      setCreated(r);
      // Payout numbers aren't needed any more: drop them from memory.
      setV((c) => ({ ...c, accountNumber: "", accountNumber2: "" }));
      setStep(PAPERS);
      setReached(PAPERS);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setServerError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const locality = localities.find((l) => l.id === v.localityId);
  const back = (
    <Button
      variant="ghost"
      disabled={busy}
      onClick={() => {
        setErrors({});
        setServerError(null);
        setStep((n) => n - 1);
        window.scrollTo({ top: 0 });
      }}
    >
      {ta("admin.sel.reg.back")}
    </Button>
  );
  const stepTitle = (title: string, desc: string) => (
    <div>
      <h2 ref={heading} tabIndex={-1} className="text-h2 font-semibold text-ink outline-none">
        {title}
      </h2>
      <p className="mt-1 text-body-sm text-ink-2">{desc}</p>
    </div>
  );

  const shopLabel = existing?.shop ?? (v.shopName.trim() || v.legalName.trim());

  return (
    <div className="max-w-3xl min-w-0">
      {/* Steps ------------------------------------------------------------------------------------- */}
      <nav aria-label={ta("admin.sel.reg.stepsLabel")} className="mb-5">
        <ol className="flex gap-1.5">
          {STEPS.map((label, i) => {
            const locked = created ? i < PAPERS : false;
            const done = i < reached || (created !== null && i < PAPERS);
            const canGo = !locked && i <= reached && i !== step && !finished && !created;
            return (
              <li key={label} className="min-w-0 flex-1">
                <button
                  type="button"
                  disabled={!canGo}
                  aria-current={i === step && !finished ? "step" : undefined}
                  onClick={() => {
                    setErrors({});
                    setStep(i);
                  }}
                  className="group flex min-h-11 w-full flex-col justify-start gap-1.5 pt-1 text-left disabled:cursor-default"
                >
                  <span
                    className={cn(
                      "h-1 rounded-full",
                      i === step && !finished
                        ? "bg-navy"
                        : done || finished
                          ? "bg-ink-3"
                          : "bg-line",
                    )}
                  />
                  <span
                    className={cn(
                      "hidden items-center gap-1 truncate text-caption md:flex",
                      i === step && !finished ? "font-semibold text-navy" : "text-ink-2",
                    )}
                  >
                    {done || finished ? <Check size={12} weight="bold" aria-hidden /> : null}
                    {label}
                  </span>
                  <span className="sr-only md:hidden">{label}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {!finished ? (
          <p className="mt-2 text-caption text-ink-3">
            {ta("admin.sel.reg.stepOf", { n: step + 1, total: STEPS.length, name: STEPS[step]! })}
          </p>
        ) : null}
      </nav>

      <div className="rounded-md border border-line bg-surface p-4 sm:p-6">
        {/* 1. Owner ------------------------------------------------------------------------------- */}
        {step === 0 ? (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
            className="flex flex-col gap-5"
          >
            {stepTitle(ta("admin.sel.reg.owner.title"), ta("admin.sel.reg.owner.desc"))}
            <div className="grid gap-5 sm:grid-cols-2">
              <FieldRow
                id={f("ownerPhone")}
                label={ta("admin.sel.reg.owner.phone")}
                hint={ta("admin.sel.reg.owner.phoneHint")}
                error={errors.ownerPhone}
              >
                <div className="flex">
                  <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body text-ink-2">
                    +91
                  </span>
                  {text("ownerPhone", {
                    type: "tel",
                    inputMode: "numeric",
                    autoComplete: "off",
                    maxLength: 14,
                    hint: true,
                    className: "num rounded-l-none",
                  })}
                </div>
              </FieldRow>
              <FieldRow
                id={f("ownerName")}
                label={ta("admin.sel.reg.owner.name")}
                error={errors.ownerName}
              >
                {text("ownerName", { maxLength: 60, autoComplete: "off" })}
              </FieldRow>
            </div>
            <FieldRow
              id={f("note")}
              label={ta("admin.sel.reg.owner.note")}
              optional
              hint={ta("admin.sel.reg.owner.noteHint")}
            >
              {text("note", { maxLength: 300, hint: true })}
            </FieldRow>
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{ta("admin.sel.reg.continue")}</Button>
            </div>
          </form>
        ) : null}

        {/* 2. Business ---------------------------------------------------------------------------- */}
        {step === 1 ? (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
            className="flex flex-col gap-5"
          >
            {stepTitle(ta("admin.sel.reg.business.title"), ta("admin.sel.reg.business.desc"))}
            <FieldRow
              id={f("legalName")}
              label={ta("admin.sel.reg.business.legalName")}
              hint={ta("admin.sel.reg.business.legalNameHint")}
              error={errors.legalName}
            >
              {text("legalName", { maxLength: 120, autoComplete: "off", hint: true })}
            </FieldRow>
            <FieldRow
              id={f("displayName")}
              label={ta("admin.sel.reg.business.displayName")}
              optional
              hint={ta("admin.sel.reg.business.displayNameHint")}
              error={errors.displayName}
            >
              {text("displayName", { maxLength: 60, autoComplete: "off", hint: true })}
            </FieldRow>
            <FieldRow id={f("businessType")} label={ta("admin.sellers.detail.businessType")}>
              <select
                id={f("businessType")}
                value={v.businessType}
                onChange={(e) => set("businessType", e.target.value)}
                className={inputClass}
              >
                {BUSINESS_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {BUSINESS_LABEL[t]}
                  </option>
                ))}
              </select>
            </FieldRow>
            <div className="grid gap-5 sm:grid-cols-2">
              <FieldRow
                id={f("pan")}
                label={ta("admin.sel.reg.business.pan")}
                hint={ta("admin.sel.reg.business.panHint")}
                error={errors.pan}
              >
                {text("pan", {
                  maxLength: 10,
                  autoCapitalize: "characters",
                  autoComplete: "off",
                  spellCheck: false,
                  placeholder: "ABCDE1234F",
                  hint: true,
                  className: "num uppercase placeholder:normal-case",
                })}
              </FieldRow>
              <FieldRow
                id={f("panHolderName")}
                label={ta("admin.sel.reg.business.panHolder")}
                hint={ta("admin.sel.reg.business.panHolderHint")}
                error={errors.panHolderName}
              >
                {text("panHolderName", { maxLength: 120, autoComplete: "off", hint: true })}
              </FieldRow>
              <FieldRow
                id={f("gstin")}
                label={ta("admin.sellers.detail.gstin")}
                optional
                hint={ta("admin.sel.reg.business.gstinHint")}
                error={errors.gstin}
              >
                {text("gstin", {
                  maxLength: 15,
                  autoCapitalize: "characters",
                  autoComplete: "off",
                  spellCheck: false,
                  hint: true,
                  className: "num uppercase",
                })}
              </FieldRow>
              <FieldRow
                id={f("gstEnrolmentNo")}
                label={ta("admin.sel.reg.business.enrolment")}
                optional
                hint={ta("admin.sel.reg.business.enrolmentHint")}
                error={errors.gstEnrolmentNo}
              >
                {text("gstEnrolmentNo", { maxLength: 30, autoComplete: "off", hint: true })}
              </FieldRow>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{ta("admin.sel.reg.continue")}</Button>
              {back}
            </div>
          </form>
        ) : null}

        {/* 3. Shop -------------------------------------------------------------------------------- */}
        {step === 2 ? (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
            className="flex flex-col gap-5"
          >
            {stepTitle(ta("admin.sel.reg.shop.title"), ta("admin.sel.reg.shop.desc"))}
            <div className="grid gap-5 sm:grid-cols-2">
              <FieldRow
                id={f("shopName")}
                label={ta("admin.sellers.detail.shopName")}
                hint={ta("admin.sel.reg.shop.nameHint")}
                error={errors.shopName}
              >
                {text("shopName", { maxLength: 60, autoComplete: "off", hint: true })}
              </FieldRow>
              <FieldRow
                id={f("tagline")}
                label={ta("admin.sel.reg.shop.tagline")}
                optional
                hint={ta("admin.sel.reg.shop.taglineHint")}
              >
                {text("tagline", { maxLength: 120, autoComplete: "off", hint: true })}
              </FieldRow>
              <FieldRow
                id={f("shopOwnerName")}
                label={ta("admin.sel.reg.shop.ownerName")}
                error={errors.shopOwnerName}
              >
                {text("shopOwnerName", { maxLength: 60, autoComplete: "off" })}
              </FieldRow>
              <FieldRow
                id={f("shopPhone")}
                label={ta("admin.sellers.detail.shopPhone")}
                hint={ta("admin.sel.reg.shop.phoneHint")}
                error={errors.shopPhone}
              >
                {text("shopPhone", {
                  type: "tel",
                  inputMode: "numeric",
                  autoComplete: "off",
                  maxLength: 14,
                  hint: true,
                  className: "num",
                })}
              </FieldRow>
            </div>
            <FieldRow
              id={f("contactEmail")}
              label={ta("admin.sel.reg.shop.email")}
              hint={ta("admin.sel.reg.shop.emailHint")}
              error={errors.contactEmail}
            >
              {text("contactEmail", {
                type: "email",
                inputMode: "email",
                autoComplete: "off",
                autoCapitalize: "none",
                spellCheck: false,
                maxLength: 254,
                hint: true,
              })}
            </FieldRow>
            <FieldRow
              id={f("line1")}
              label={ta("admin.sel.reg.shop.line1")}
              hint={ta("admin.sel.reg.shop.line1Hint")}
              error={errors.line1}
            >
              {text("line1", { maxLength: 120, autoComplete: "off", hint: true })}
            </FieldRow>
            <FieldRow
              id={f("localityId")}
              label={ta("admin.sel.reg.shop.locality")}
              hint={
                localities.length
                  ? ta("admin.sel.reg.shop.localityHint")
                  : ta("admin.sel.reg.shop.noLocalities")
              }
              error={errors.localityId}
            >
              <select
                id={f("localityId")}
                value={v.localityId}
                onChange={(e) => set("localityId", e.target.value)}
                aria-invalid={errors.localityId ? true : undefined}
                aria-describedby={described("localityId", true)}
                className={inputClass}
              >
                <option value="" disabled>
                  {ta("admin.sel.reg.shop.chooseLocality")}
                </option>
                {localities.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}, {l.pincode}
                  </option>
                ))}
              </select>
            </FieldRow>
            <div className="grid gap-5 sm:grid-cols-2">
              <FieldRow
                id={`${uid}-district`}
                label={ta("admin.sel.reg.shop.district")}
                hint={ta("admin.sel.reg.shop.districtHint")}
              >
                <input
                  id={`${uid}-district`}
                  value={SELLER_DISTRICT}
                  readOnly
                  aria-readonly="true"
                  aria-describedby={`${uid}-district-hint`}
                  className={cn(inputClass, "bg-sunken text-ink-2")}
                />
              </FieldRow>
              <FieldRow id={`${uid}-state`} label={ta("admin.sel.reg.shop.state")}>
                <input
                  id={`${uid}-state`}
                  value={SELLER_STATE}
                  readOnly
                  aria-readonly="true"
                  className={cn(inputClass, "bg-sunken text-ink-2")}
                />
              </FieldRow>
              <FieldRow
                id={f("prepMinutes")}
                label={ta("admin.sel.reg.shop.prep")}
                hint={ta("admin.sel.reg.shop.prepHint")}
                error={errors.prepMinutes}
              >
                {text("prepMinutes", {
                  type: "number",
                  inputMode: "numeric",
                  min: 5,
                  max: 240,
                  step: 5,
                  hint: true,
                  className: "num",
                })}
              </FieldRow>
            </div>
            <DeliveryAreaFields
              labels={AREA_LABELS}
              formatDistance={km}
              mode={area.mode}
              onModeChange={(mode) => changeArea({ mode })}
              pincodes={area.pincodes}
              onPincodesChange={(pincodes) => changeArea({ pincodes })}
              zones={area.zones}
              onZonesChange={(zones) => changeArea({ zones })}
              zoneOptions={localities.map((l) => l.name)}
              radiusM={Number(v.deliveryRadiusM)}
              onRadiusChange={(m) => set("deliveryRadiusM", String(m))}
              radii={DELIVERY_RADII_M}
              error={areaProblem}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{ta("admin.sel.reg.continue")}</Button>
              {back}
            </div>
          </form>
        ) : null}

        {/* 4. Payout ------------------------------------------------------------------------------ */}
        {step === 3 ? (
          <form
            noValidate
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
            className="flex flex-col gap-5"
          >
            {stepTitle(ta("admin.sel.reg.payout.title"), ta("admin.sel.reg.payout.desc"))}
            <fieldset>
              <legend className="text-body-sm font-medium text-ink">
                {ta("admin.sel.reg.payout.method")}
              </legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(["upi", "bank"] as const).map((m) => (
                  <label
                    key={m}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm border px-3 text-body-sm",
                      v.method === m
                        ? "border-navy bg-navy-subtle font-medium text-navy"
                        : "border-control text-ink hover:border-ink",
                    )}
                  >
                    <input
                      type="radio"
                      name="method"
                      value={m}
                      checked={v.method === m}
                      onChange={() => set("method", m)}
                      className="size-4 accent-navy"
                    />
                    {m === "upi"
                      ? ta("admin.sellers.detail.upi")
                      : ta("admin.sellers.detail.bankAccount")}
                  </label>
                ))}
              </div>
            </fieldset>
            <FieldRow
              id={f("holderName")}
              label={ta("admin.sellers.detail.accountHolder")}
              hint={ta("admin.sel.reg.payout.holderHint")}
              error={errors.holderName}
            >
              {text("holderName", { maxLength: 120, autoComplete: "off", hint: true })}
            </FieldRow>
            {v.method === "upi" ? (
              <FieldRow
                id={f("upiId")}
                label={ta("admin.sellers.detail.upiId")}
                hint={ta("admin.sel.reg.payout.upiHint")}
                error={errors.upiId}
              >
                {text("upiId", {
                  autoComplete: "off",
                  autoCapitalize: "none",
                  spellCheck: false,
                  maxLength: 100,
                  hint: true,
                })}
              </FieldRow>
            ) : (
              <div className="grid gap-5 sm:grid-cols-2">
                <FieldRow
                  id={f("accountNumber")}
                  label={ta("admin.sel.reg.payout.account")}
                  hint={ta("admin.sel.reg.payout.accountHint")}
                  error={errors.accountNumber}
                >
                  {text("accountNumber", {
                    type: "text",
                    inputMode: "numeric",
                    autoComplete: "off",
                    spellCheck: false,
                    maxLength: 18,
                    hint: true,
                    className: "num",
                    onChange: (e) => set("accountNumber", e.target.value.replace(/\D/g, "")),
                  })}
                </FieldRow>
                <FieldRow
                  id={f("accountNumber2")}
                  label={ta("admin.sel.reg.payout.account2")}
                  error={errors.accountNumber2}
                >
                  {text("accountNumber2", {
                    type: "text",
                    inputMode: "numeric",
                    autoComplete: "off",
                    spellCheck: false,
                    maxLength: 18,
                    className: "num",
                    onPaste: (e) => e.preventDefault(),
                    onChange: (e) => set("accountNumber2", e.target.value.replace(/\D/g, "")),
                  })}
                </FieldRow>
                <FieldRow
                  id={f("ifsc")}
                  label={ta("admin.sel.reg.payout.ifsc")}
                  hint={ta("admin.sel.reg.payout.ifscHint")}
                  error={errors.ifsc}
                >
                  {text("ifsc", {
                    maxLength: 11,
                    autoCapitalize: "characters",
                    autoComplete: "off",
                    spellCheck: false,
                    placeholder: "SBIN0001234",
                    hint: true,
                    className: "num uppercase placeholder:normal-case",
                  })}
                </FieldRow>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{ta("admin.sel.reg.continue")}</Button>
              {back}
            </div>
          </form>
        ) : null}

        {/* 5. Review & create --------------------------------------------------------------------- */}
        {step === 4 ? (
          <div className="flex flex-col gap-5">
            {stepTitle(ta("admin.sel.reg.review.title"), ta("admin.sel.reg.review.desc"))}
            <Summary
              title={ta("admin.sel.reg.step.owner")}
              onEdit={() => setStep(0)}
              rows={[
                [ta("admin.sel.reg.owner.phone"), phone(mobile(v.ownerPhone) ?? v.ownerPhone)],
                [ta("admin.sel.reg.owner.name"), v.ownerName],
                [ta("admin.sel.reg.owner.note"), v.note || "—"],
              ]}
            />
            <Summary
              title={ta("admin.sel.reg.step.business")}
              onEdit={() => setStep(1)}
              rows={[
                [ta("admin.sel.reg.business.legalName"), v.legalName],
                [ta("admin.sel.reg.business.displayName"), v.displayName.trim() || v.legalName],
                [ta("admin.sellers.detail.businessType"), BUSINESS_LABEL[v.businessType] ?? ""],
                [ta("admin.sel.reg.business.pan"), v.pan.toUpperCase()],
                [ta("admin.sel.reg.business.panHolder"), v.panHolderName],
                [
                  ta("admin.sel.reg.review.gst"),
                  v.gstin.toUpperCase() ||
                    (v.gstEnrolmentNo
                      ? ta("admin.sellers.detail.gstEnrolment", { no: v.gstEnrolmentNo })
                      : ta("admin.sellers.detail.gstNone")),
                ],
              ]}
            />
            <Summary
              title={ta("admin.sel.reg.step.shop")}
              onEdit={() => setStep(2)}
              rows={[
                [ta("admin.sellers.detail.shopName"), v.shopName],
                [ta("admin.sel.reg.shop.ownerName"), v.shopOwnerName],
                [ta("admin.sellers.detail.shopPhone"), phone(mobile(v.shopPhone) ?? v.shopPhone)],
                [ta("admin.sel.reg.shop.email"), v.contactEmail],
                [
                  ta("admin.sellers.detail.address"),
                  [v.line1, locality ? `${locality.name} ${locality.pincode}` : "", SELLER_DISTRICT]
                    .filter(Boolean)
                    .join(", "),
                ],
                [ta("admin.sel.reg.area.summary"), areaSummary(area, Number(v.deliveryRadiusM))],
                [ta("admin.sel.reg.shop.prep"), ta("admin.sel.mins", { mins: v.prepMinutes })],
              ]}
            />
            <Summary
              title={ta("admin.sel.reg.step.payout")}
              onEdit={() => setStep(3)}
              rows={[
                [
                  ta("admin.sel.reg.payout.method"),
                  v.method === "upi"
                    ? ta("admin.sellers.detail.upi")
                    : ta("admin.sellers.detail.bankAccount"),
                ],
                [ta("admin.sellers.detail.accountHolder"), v.holderName],
                v.method === "upi"
                  ? [ta("admin.sellers.detail.upiId"), v.upiId.toLowerCase()]
                  : [
                      ta("admin.sel.reg.payout.account"),
                      `•••• ${v.accountNumber.slice(-4)} · ${v.ifsc.toUpperCase()}`,
                    ],
              ]}
            />
            <p className="flex items-start gap-2 rounded-sm bg-info-subtle px-3 py-2.5 text-body-sm text-info">
              <SignIn size={18} aria-hidden className="mt-px shrink-0" />
              {ta("admin.sel.reg.review.next")}
            </p>
            {serverError ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
              >
                <WarningCircle size={18} aria-hidden className="mt-px shrink-0" />
                {serverError}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void create()} loading={busy}>
                {ta("admin.sel.reg.review.create")}
              </Button>
              {back}
            </div>
          </div>
        ) : null}

        {/* 6. Papers ------------------------------------------------------------------------------ */}
        {step === PAPERS && created && !finished ? (
          <Papers
            sellerId={created.sellerId}
            shop={shopLabel}
            canUpload={existing?.canUpload ?? true}
            existing={existing?.docs ?? []}
            createdAccount={created.createdAccount}
            fresh={!existing}
            headingRef={heading}
            onFinish={() => {
              setFinished(true);
              window.scrollTo({ top: 0 });
            }}
          />
        ) : null}

        {finished && created ? (
          <div className="flex flex-col gap-4">
            <CheckCircle size={40} weight="fill" aria-hidden className="text-success" />
            <h2 ref={heading} tabIndex={-1} className="text-h2 font-semibold text-ink outline-none">
              {existing
                ? ta("admin.sel.reg.done.titleExisting", { shop: shopLabel })
                : ta("admin.sel.reg.done.title", { shop: shopLabel })}
            </h2>
            <p className="max-w-2xl text-body text-ink-2">
              {ta("admin.sel.reg.done.body", {
                phone: existing ? (existing.phone ?? "—") : phone(mobile(v.ownerPhone)),
              })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                href={`/sellers/${created.sellerId}`}
                className={buttonClass({ variant: "primary" })}
              >
                {ta("admin.sel.reg.done.open")}
              </Link>
              <Link
                href="/sellers/approvals?status=draft"
                className={buttonClass({ variant: "secondary" })}
              >
                {ta("admin.sel.reg.done.queue")}
              </Link>
              {!existing ? (
                <a href={withBase("/sellers/new")} className={buttonClass({ variant: "ghost" })}>
                  {ta("admin.sel.reg.done.another")}
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Summary({
  title,
  rows,
  onEdit,
}: {
  title: string;
  rows: [string, string][];
  onEdit: () => void;
}) {
  return (
    <section className="min-w-0 rounded-sm border border-line">
      <div className="flex min-h-11 items-center justify-between gap-2 border-b border-line px-3">
        <h3 className="text-body-sm font-semibold text-ink">{title}</h3>
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex min-h-11 items-center gap-1 rounded-sm px-2 text-body-sm font-medium text-navy hover:underline"
        >
          <PencilSimple size={14} aria-hidden />
          {ta("admin.sel.reg.review.edit")}
          <span className="sr-only"> {title}</span>
        </button>
      </div>
      <dl className="grid gap-x-6 gap-y-2.5 px-3 py-3 sm:grid-cols-2">
        {rows.map(([k, val]) => (
          <div key={k} className="min-w-0">
            <dt className="text-caption text-ink-3">{k}</dt>
            <dd className="text-body-sm break-words text-ink">{val || "—"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* Papers --------------------------------------------------------------------------------------------- */

type Upload =
  | { state: "idle" }
  | { state: "uploading"; name: string }
  | { state: "done"; preview: string; kind: "pdf" | "image"; name: string }
  | { state: "error"; message: string };

function Papers({
  sellerId,
  shop,
  canUpload,
  existing,
  createdAccount,
  fresh,
  headingRef,
  onFinish,
}: {
  sellerId: string;
  shop: string;
  canUpload: boolean;
  existing: ExistingDoc[];
  createdAccount: boolean;
  fresh: boolean;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  onFinish: () => void;
}) {
  const [uploads, setUploads] = useState<Partial<Record<DocType, Upload>>>({});
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const has = (t: DocType) => uploads[t]?.state === "done" || existing.some((d) => d.docType === t);
  const missing = DOCS.filter((d) => d.required && !has(d.type));
  const uploading = Object.values(uploads).some((u) => u?.state === "uploading");

  async function upload(t: DocType, file: File | undefined, photoOnly: boolean) {
    if (!file) return;
    const pdf = file.type === "application/pdf";
    if (file.size > MAX_BYTES)
      return setUploads((u) => ({
        ...u,
        [t]: { state: "error", message: ta("admin.sel.reg.up.tooBig") },
      }));
    if (!["image/jpeg", "image/png", "application/pdf"].includes(file.type) || (photoOnly && pdf))
      return setUploads((u) => ({
        ...u,
        [t]: {
          state: "error",
          message: photoOnly ? ta("admin.sel.reg.up.photoOnly") : ta("admin.sel.reg.up.badType"),
        },
      }));
    setUploads((u) => ({ ...u, [t]: { state: "uploading", name: file.name } }));
    const body = new FormData();
    body.set("docType", t);
    body.set("file", file);
    try {
      const res = await fetch(`${API_URL}/upload/kyc?sellerId=${encodeURIComponent(sellerId)}`, {
        method: "POST",
        credentials: "include",
        body,
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!res.ok) throw new Error(json.message ?? ta("admin.sel.reg.up.failed"));
      const preview = URL.createObjectURL(file);
      urls.current.push(preview);
      setUploads((u) => ({
        ...u,
        [t]: { state: "done", preview, kind: pdf ? "pdf" : "image", name: file.name },
      }));
    } catch (e) {
      setUploads((u) => ({
        ...u,
        [t]: {
          state: "error",
          message: e instanceof TypeError ? ta("admin.errors.offline") : errorMessage(e),
        },
      }));
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {fresh ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-sm bg-success-subtle px-3 py-2.5 text-body-sm text-success"
        >
          <CheckCircle size={18} weight="fill" aria-hidden className="mt-px shrink-0" />
          {createdAccount
            ? ta("admin.sel.reg.up.createdNew", { shop })
            : ta("admin.sel.reg.up.created", { shop })}
        </p>
      ) : null}
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-h2 font-semibold text-ink outline-none">
          {ta("admin.sel.reg.up.title")}
        </h2>
        <p className="mt-1 text-body-sm text-ink-2">{ta("admin.sel.reg.up.desc")}</p>
      </div>
      {!canUpload ? (
        <p className="flex items-start gap-2 rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-warning">
          <WarningCircle size={18} aria-hidden className="mt-px shrink-0" />
          {ta("admin.sel.reg.up.locked")}
        </p>
      ) : null}
      <ul className="grid min-w-0 gap-4 sm:grid-cols-2">
        {DOCS.map((d) => {
          const u = uploads[d.type] ?? { state: "idle" as const };
          const old = [...existing].reverse().find((x) => x.docType === d.type);
          const inputId = `kyc-${d.type}`;
          const label = DOC_LABEL[d.type] ?? d.type;
          const buttonText =
            u.state === "uploading"
              ? ta("admin.sel.reg.up.uploading")
              : u.state === "done" || old
                ? ta("admin.sel.reg.up.replace", { doc: label })
                : ta("admin.sel.reg.up.choose", { doc: label });
          return (
            <li
              key={d.type}
              className="flex min-w-0 flex-col gap-2 rounded-sm border border-line p-3"
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <h3 className="text-body-sm font-semibold text-ink">
                  {label}
                  {!d.required ? (
                    <span className="font-normal text-ink-3"> {ta("admin.common.optional")}</span>
                  ) : null}
                </h3>
                {u.state === "done" || (old && u.state !== "error" && u.state !== "uploading") ? (
                  <span className="inline-flex items-center gap-1 text-caption font-medium text-success">
                    <CheckCircle size={14} weight="fill" aria-hidden />
                    {ta("admin.sel.reg.up.uploaded")}
                  </span>
                ) : null}
              </div>
              {u.state === "done" ? (
                <MediaFrame
                  src={u.preview}
                  unoptimized
                  alt={label}
                  kind={u.kind}
                  ratio="4/3"
                  fit="contain"
                  zoomable={u.kind === "image"}
                />
              ) : old ? (
                <MediaFrame
                  src={withBase(`/kyc/${old.id}`)}
                  unoptimized
                  alt={label}
                  kind={old.kind}
                  ratio="4/3"
                  fit="contain"
                  zoomable={old.kind === "image"}
                />
              ) : (
                <MediaFrame src={null} alt={label} ratio="4/3" />
              )}
              <p id={`${inputId}-hint`} className="text-caption text-ink-3">
                {d.why}{" "}
                {d.photoOnly ? ta("admin.sel.reg.up.photoRule") : ta("admin.sel.reg.up.rule")}
              </p>
              {u.state === "error" ? (
                <FieldHint id={`${inputId}-error`} tone="error" className="mt-0">
                  {u.message}
                </FieldHint>
              ) : null}
              <input
                id={inputId}
                type="file"
                className="peer sr-only"
                accept={
                  d.photoOnly ? "image/jpeg,image/png" : "image/jpeg,image/png,application/pdf"
                }
                disabled={!canUpload || u.state === "uploading"}
                aria-describedby={
                  u.state === "error" ? `${inputId}-hint ${inputId}-error` : `${inputId}-hint`
                }
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void upload(d.type, file, d.photoOnly);
                }}
              />
              <label
                htmlFor={inputId}
                className={cn(
                  buttonClass({ variant: "secondary" }),
                  "cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-navy peer-focus-visible:ring-offset-2",
                  (!canUpload || u.state === "uploading") && "pointer-events-none opacity-50",
                )}
              >
                <FileArrowUp size={18} aria-hidden />
                <span>{buttonText}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {missing.length ? (
        <p className="flex items-start gap-2 text-body-sm text-ink-2">
          <WarningCircle size={18} aria-hidden className="mt-px shrink-0 text-warning" />
          {ta("admin.sel.reg.up.stillNeeded", {
            docs: missing.map((m) => DOC_LABEL[m.type]).join(", "),
          })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={onFinish} disabled={uploading}>
          {missing.length ? ta("admin.sel.reg.up.finishLater") : ta("admin.sel.reg.up.finish")}
        </Button>
      </div>
    </div>
  );
}
