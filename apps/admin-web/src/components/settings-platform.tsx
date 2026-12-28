"use client";

/**
 * The owner's Settings forms (phase2plan.md 4.15). Each section is its own form with a Save bar that appears when
 * something changed; saving goes through the API (super admin only, audited with before/after) and refreshes the
 * page. Errors stay next to the form.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useRouter } from "next/navigation";
import { PencilSimple, Plus } from "@phosphor-icons/react";
import type {
  AppSettings,
  BusinessSettings,
  ExpressSettings,
  FeatureFlagRow,
  MoneySettingsView,
  OrderSettings,
} from "@toumun/contracts";
import { feePercentLabel, PAYMENT_FEE_MAX_BPS, paymentFeeFor, paymentFeeRiseNeedsApproval } from "@toumun/domain";
import { formatINR } from "@toumun/utils/money";
import { FLAG_ROLES } from "@toumun/contracts";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";
import { ago } from "@/lib/format";
import { ConfirmDialog } from "./confirm-dialog";
import { FieldHint } from "./field-hint";
import { Chip, Empty } from "./ui";
import { SaveBar } from "./save-bar";
import { toast } from "./toast";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (f: FormData, k: string) => Math.round(Number(str(f, k) || 0));
const rupeesIn = (f: FormData, k: string) =>
  Math.round(Number(str(f, k).replace(/[,₹\s]/g, "") || 0) * 100);
const rupeesOut = (p: number) => String(p / 100);
const selectClass = `${inputClass} pr-8`;

function RupeeInput({
  id,
  name,
  value,
  hint,
  onChange,
  readOnly,
}: {
  id: string;
  name: string;
  value: number;
  hint?: boolean;
  onChange?: (text: string) => void;
  readOnly?: boolean;
}) {
  return (
    <div className="flex">
      <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
        ₹
      </span>
      <input
        id={id}
        name={name}
        inputMode="decimal"
        defaultValue={rupeesOut(value)}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
        readOnly={readOnly}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className={`${inputClass} num min-w-0 rounded-l-none`}
      />
    </div>
  );
}

function NumberInput({
  id,
  name,
  value,
  min,
  max,
  hint,
}: {
  id: string;
  name: string;
  value: number;
  min: number;
  max: number;
  hint?: boolean;
}) {
  return (
    <input
      id={id}
      name={name}
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      defaultValue={value}
      aria-describedby={hint ? `${id}-hint` : undefined}
      className={`${inputClass} num`}
    />
  );
}

/** A section form: Save bar while dirty, inline error, toast + refresh after saving. */
function SectionForm({
  id,
  children,
  onSave,
}: {
  id: string;
  children: ReactNode;
  onSave: (f: FormData) => Promise<unknown>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState(0);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSave(new FormData(e.currentTarget));
      setSavedAt(Date.now());
      toast(ta("admin.set.saved"));
      router.refresh();
    } catch (err) {
      setError(errorMessage(err, ta("admin.set.saveFailed")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <form id={id} noValidate onSubmit={submit} className="flex flex-col gap-5">
        {children}
        {error ? (
          <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
            {error}
          </p>
        ) : null}
        <div>
          <Button type="submit" variant="secondary" loading={busy}>
            {ta("admin.set.save")}
          </Button>
        </div>
      </form>
      <SaveBar form={id} saving={busy} savedKey={savedAt} />
    </>
  );
}

function Group({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-4 border-t border-line pt-4">
      <legend className="float-left mb-1 w-full text-body-sm font-semibold text-ink">{title}</legend>
      {intro ? <p className="-mt-2 text-caption text-ink-3">{intro}</p> : null}
      {children}
    </fieldset>
  );
}

function Toggle({
  id,
  name,
  checked,
  label,
  hint,
}: {
  id: string;
  name: string;
  checked: boolean;
  label: string;
  hint?: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-sm border border-line p-3">
      <input
        id={id}
        type="checkbox"
        name={name}
        defaultChecked={checked}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="mt-0.5 size-5 shrink-0 accent-navy"
      />
      <div className="min-w-0">
        <label htmlFor={id} className="block text-body-sm font-medium">
          {label}
        </label>
        {hint ? (
          <p id={`${id}-hint`} className="text-caption text-ink-3">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

// Business & support ----------------------------------------------------------------------------------------------

export function BusinessForm({ value }: { value: BusinessSettings }) {
  return (
    <SectionForm
      id="form-business"
      onSave={(f) =>
        clientApi.admin.platform.saveBusiness({
          legalName: str(f, "legalName"),
          tradeName: str(f, "tradeName"),
          gstin: str(f, "gstin").toUpperCase(),
          address: str(f, "address"),
          supportPhone: str(f, "supportPhone"),
          supportEmail: str(f, "supportEmail"),
          grievanceOfficer: str(f, "grievanceOfficer"),
          grievanceEmail: str(f, "grievanceEmail"),
          grievancePhone: str(f, "grievancePhone"),
          reportProblemEmails: str(f, "problemEmails")
            .split(/[\s,;]+/)
            .map((e) => e.trim())
            .filter(Boolean),
        })
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="b-legal" label={ta("admin.set.business.legalName")} hint={ta("admin.set.business.legalNameHint")}>
          <input id="b-legal" name="legalName" required maxLength={120} defaultValue={value.legalName} aria-describedby="b-legal-hint" className={inputClass} />
        </Field>
        <Field id="b-trade" label={ta("admin.set.business.tradeName")}>
          <input id="b-trade" name="tradeName" maxLength={80} defaultValue={value.tradeName} className={inputClass} />
        </Field>
        <Field id="b-gstin" label={ta("admin.set.business.gstin")} hint={ta("admin.set.business.gstinHint")}>
          <input id="b-gstin" name="gstin" maxLength={15} autoCapitalize="characters" spellCheck={false} defaultValue={value.gstin} aria-describedby="b-gstin-hint" className={`${inputClass} num uppercase`} />
        </Field>
        <Field id="b-address" label={ta("admin.set.business.address")}>
          <input id="b-address" name="address" required maxLength={200} defaultValue={value.address} className={inputClass} />
        </Field>
      </div>
      <Group title={ta("admin.set.business.supportTitle")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="b-sphone" label={ta("admin.set.business.supportPhone")}>
            <input id="b-sphone" name="supportPhone" type="tel" inputMode="tel" maxLength={20} defaultValue={value.supportPhone} className={`${inputClass} num`} />
          </Field>
          <Field id="b-semail" label={ta("admin.set.business.supportEmail")} hint={ta("admin.set.business.supportEmailHint")}>
            <input id="b-semail" name="supportEmail" type="email" maxLength={254} defaultValue={value.supportEmail} aria-describedby="b-semail-hint" className={inputClass} />
          </Field>
        </div>
        <Field id="b-problem" label={ta("admin.set.business.problemEmails")} hint={ta("admin.set.business.problemEmailsHint")}>
          <textarea id="b-problem" name="problemEmails" rows={3} defaultValue={value.reportProblemEmails.join("\n")} aria-describedby="b-problem-hint" spellCheck={false} className={`${inputClass} h-auto py-2.5`} />
        </Field>
      </Group>
      <Group title={ta("admin.set.business.grievanceTitle")} intro={ta("admin.set.business.grievanceIntro")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="b-gname" label={ta("admin.set.business.grievanceOfficer")}>
            <input id="b-gname" name="grievanceOfficer" required maxLength={120} defaultValue={value.grievanceOfficer} className={inputClass} />
          </Field>
          <Field id="b-gemail" label={ta("admin.set.business.grievanceEmail")}>
            <input id="b-gemail" name="grievanceEmail" type="email" maxLength={254} defaultValue={value.grievanceEmail} className={inputClass} />
          </Field>
          <Field id="b-gphone" label={ta("admin.set.business.grievancePhone")}>
            <input id="b-gphone" name="grievancePhone" type="tel" inputMode="tel" maxLength={20} defaultValue={value.grievancePhone} className={`${inputClass} num`} />
          </Field>
        </div>
      </Group>
    </SectionForm>
  );
}

// Money ---------------------------------------------------------------------------------------------------------

/** "2.00" → 200 bps; null when it isn't a rate from 0 to 5% with at most 2 decimals. */
function bpsFromPercent(text: string): number | null {
  const t = text.trim().replace(/%$/, "").trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps >= 0 && bps <= PAYMENT_FEE_MAX_BPS ? bps : null;
}

const percentFromBps = (bps: number) => (bps / 100).toFixed(2);

/**
 * Who pays the payment fee on online orders and at what rate (docs/adr/017-payment-fee.md), with a live example.
 * Any rise, or switching to "shops pay", goes to a second person to approve (two-person rule); the form says so
 * before saving and asks for a reason (MoneyForm).
 */
function PaymentFeeFields({ value, onRise }: { value: MoneySettingsView; onRise: (rise: boolean) => void }) {
  const [policy, setPolicy] = useState<"seller" | "platform">(value.gatewayFeePolicy);
  const [rate, setRate] = useState(percentFromBps(value.paymentFeeBps));
  const bps = bpsFromPercent(rate);
  const example = paymentFeeFor({ base: 100_000, paymentMethod: "online", policy: "seller", bps: bps ?? 0 });
  const rise =
    bps != null &&
    paymentFeeRiseNeedsApproval({ policy: value.gatewayFeePolicy, bps: value.paymentFeeBps }, { policy, bps });
  const pending = value.paymentFeePending;
  useEffect(() => onRise(rise), [rise, onRise]);
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" aria-describedby="m-fee-note">
      <legend className="mb-2 text-body-sm font-semibold text-ink">{ta("admin.set.money.feePolicy")}</legend>
      {pending ? (
        <p role="status" className="rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-ink">
          {ta("admin.set.money.feePending", {
            what:
              pending.gatewayFeePolicy === "seller"
                ? ta("admin.set.money.feePendingSeller", { rate: feePercentLabel(pending.paymentFeeBps) })
                : ta("admin.set.money.feePendingPlatform"),
            who: pending.requestedBy ?? ta("admin.set.money.feePendingSomeone"),
          })}{" "}
          <a href="/approvals" className="font-medium text-navy underline underline-offset-2">
            {ta("admin.set.money.feePendingLink")}
          </a>
        </p>
      ) : null}
      <div className="grid min-w-0 gap-2 md:grid-cols-2">
        {(["seller", "platform"] as const).map((p) => (
          <label
            key={p}
            className="grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 rounded-sm border border-line p-3 has-[:checked]:border-navy has-[:checked]:bg-navy-subtle has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-navy"
          >
            <input
              type="radio"
              name="fee"
              value={p}
              checked={policy === p}
              onChange={() => setPolicy(p)}
              className="row-span-2 mt-0.5 size-5 shrink-0 accent-navy"
            />
            <span className="text-body-sm font-medium break-words">
              {ta(p === "platform" ? "admin.set.money.feePlatform" : "admin.set.money.feeSeller")}
            </span>
            <span className="text-caption text-ink-3">
              {ta(p === "platform" ? "admin.set.money.feePlatformHint" : "admin.set.money.feeSellerHint")}
            </span>
          </label>
        ))}
      </div>
      {policy === "seller" ? (
        <div className="flex min-w-0 flex-col gap-1.5 sm:max-w-xs">
          <label htmlFor="m-fee-rate" className="text-body-sm font-medium text-ink">
            {ta("admin.set.money.feeRate")}
          </label>
          <div className="flex">
            <input
              id="m-fee-rate"
              name="feeRate"
              inputMode="decimal"
              autoComplete="off"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              aria-invalid={bps == null || undefined}
              aria-describedby={bps == null ? "m-fee-rate-hint m-fee-rate-err" : "m-fee-rate-hint m-fee-example"}
              className={`${inputClass} num min-w-0 rounded-r-none`}
            />
            <span className="inline-flex h-11 items-center rounded-r-sm border border-l-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
              %
            </span>
          </div>
          <FieldHint id="m-fee-rate-hint">{ta("admin.set.money.feeRateHint")}</FieldHint>
          {bps == null ? (
            <FieldHint id="m-fee-rate-err" tone="error">
              {ta("admin.set.money.feeRateError")}
            </FieldHint>
          ) : null}
        </div>
      ) : (
        // "NEIKart absorbs" keeps the rate for if the owner switches back.
        <input type="hidden" name="feeRate" value={percentFromBps(value.paymentFeeBps)} />
      )}
      {policy === "seller" && bps != null ? (
        <p id="m-fee-example" aria-live="polite" className="rounded-sm bg-sunken px-3 py-2.5 text-body-sm text-ink">
          {ta("admin.set.money.feeExample", {
            sale: formatINR(100_000),
            fee: formatINR(example.fee),
            gst: formatINR(example.gstOnFee),
          })}
        </p>
      ) : null}
      {rise ? (
        <p role="status" className="rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-ink">
          {ta("admin.set.money.feeNeedsApproval")}
        </p>
      ) : null}
      <p id="m-fee-note" className="max-w-prose text-caption text-ink-3">
        {ta("admin.set.money.feePolicyNote")}
      </p>
    </fieldset>
  );
}

const LIMIT_FIELDS = [
  ["refundLimit", "refundSelfLimitPaise"],
  ["runLimit", "payoutRunLimitPaise"],
  ["adjLimit", "adjustmentLimitPaise"],
] as const;

export function MoneyForm({ value }: { value: MoneySettingsView }) {
  const [feeRise, setFeeRise] = useState(false);
  const [limitText, setLimitText] = useState<Record<string, string>>({});
  // Raising any second-approver limit loosens the two-person rule, so it waits for a second person too.
  const limitsRise = LIMIT_FIELDS.some(([name, key]) => {
    const t = limitText[name];
    if (t == null) return false;
    const paise = Math.round(Number(t.replace(/[,₹\s]/g, "") || 0) * 100);
    return Number.isFinite(paise) && paise > value[key];
  });
  const limitsPending = value.approvalLimitsPending;
  const onLimit = (name: string) => (text: string) => setLimitText((m) => ({ ...m, [name]: text }));
  return (
    <SectionForm
      id="form-money"
      onSave={(f) => {
        const bps = bpsFromPercent(str(f, "feeRate"));
        if (bps == null) return Promise.reject(new Error(ta("admin.set.money.feeRateError")));
        return clientApi.admin.platform.saveMoney({
          gatewayFeePolicy: str(f, "fee") === "platform" ? "platform" : "seller",
          paymentFeeBps: bps,
          paymentFeeReason: str(f, "feeReason"),
          payoutWeekday: int(f, "weekday"),
          minPayoutPaise: rupeesIn(f, "minPayout"),
          newSellerHoldDays: int(f, "holdDays"),
          refundSelfLimitPaise: rupeesIn(f, "refundLimit"),
          payoutRunLimitPaise: rupeesIn(f, "runLimit"),
          adjustmentLimitPaise: rupeesIn(f, "adjLimit"),
          approvalExpiryHours: int(f, "expiry"),
        });
      }}
    >
      <PaymentFeeFields value={value} onRise={setFeeRise} />
      <Group title={ta("admin.set.money.payoutsTitle")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="m-day" label={ta("admin.set.money.payoutDay")} hint={ta("admin.set.money.payoutDayHint")}>
            <select id="m-day" name="weekday" defaultValue={value.payoutWeekday} aria-describedby="m-day-hint" className={selectClass}>
              {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                <option key={d} value={d}>
                  {ta(`admin.set.money.weekday.${d}` as "admin.set.money.weekday.0")}
                </option>
              ))}
            </select>
          </Field>
          <Field id="m-min" label={ta("admin.set.money.minPayout")} hint={ta("admin.set.money.minPayoutHint")}>
            <RupeeInput id="m-min" name="minPayout" value={value.minPayoutPaise} hint />
          </Field>
          <Field id="m-hold" label={ta("admin.set.money.holdDays")} hint={ta("admin.set.money.holdDaysHint")}>
            <NumberInput id="m-hold" name="holdDays" value={value.newSellerHoldDays} min={0} max={365} hint />
          </Field>
        </div>
      </Group>
      <Group title={ta("admin.set.money.approvalsTitle")} intro={ta("admin.set.money.approvalsIntro")}>
        {limitsPending ? (
          <p role="status" className="rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-ink">
            {ta("admin.set.money.limitsPending", {
              refund: formatINR(limitsPending.refundSelfLimitPaise),
              run: formatINR(limitsPending.payoutRunLimitPaise),
              adj: formatINR(limitsPending.adjustmentLimitPaise),
              who: limitsPending.requestedBy ?? ta("admin.set.money.feePendingSomeone"),
            })}{" "}
            <a href="/approvals" className="font-medium text-navy underline underline-offset-2">
              {ta("admin.set.money.feePendingLink")}
            </a>
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="m-ref" label={ta("admin.set.money.refundLimit")} hint={ta("admin.set.money.refundLimitHint")}>
            <RupeeInput id="m-ref" name="refundLimit" value={value.refundSelfLimitPaise} hint onChange={onLimit("refundLimit")} readOnly={!!limitsPending} />
          </Field>
          <Field id="m-run" label={ta("admin.set.money.payoutRunLimit")}>
            <RupeeInput id="m-run" name="runLimit" value={value.payoutRunLimitPaise} onChange={onLimit("runLimit")} readOnly={!!limitsPending} />
          </Field>
          <Field id="m-adj" label={ta("admin.set.money.adjustmentLimit")} hint={ta("admin.set.money.adjustmentLimitHint")}>
            <RupeeInput id="m-adj" name="adjLimit" value={value.adjustmentLimitPaise} hint onChange={onLimit("adjLimit")} readOnly={!!limitsPending} />
          </Field>
          <Field id="m-exp" label={ta("admin.set.money.expiry")}>
            <NumberInput id="m-exp" name="expiry" value={value.approvalExpiryHours} min={1} max={168} />
          </Field>
        </div>
        {limitsRise ? (
          <p role="status" className="rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-ink">
            {ta("admin.set.money.limitsNeedApproval")}
          </p>
        ) : null}
      </Group>
      {feeRise || limitsRise ? (
        <Field id="m-fee-reason" label={ta("admin.set.money.feeReason")} hint={ta("admin.set.money.feeReasonHint")}>
          <textarea
            id="m-fee-reason"
            name="feeReason"
            rows={2}
            maxLength={300}
            aria-describedby="m-fee-reason-hint"
            className={`${inputClass} h-auto py-2.5`}
          />
        </Field>
      ) : null}
    </SectionForm>
  );
}

// Orders --------------------------------------------------------------------------------------------------------

export function OrdersForm({ value }: { value: OrderSettings & { unpaidCancelMinutes: number } }) {
  return (
    <SectionForm
      id="form-orders"
      onSave={(f) =>
        clientApi.admin.platform.saveOrders({
          sellerAcceptMinutes: int(f, "accept"),
          lateDeliveryOffer: value.lateDeliveryOffer,
        })
      }
    >
      <div className="max-w-md">
        <Field id="o-accept" label={ta("admin.set.orders.accept")} hint={ta("admin.set.orders.acceptHint")}>
          <NumberInput id="o-accept" name="accept" value={value.sellerAcceptMinutes} min={10} max={240} hint />
        </Field>
      </div>
      <div className="rounded-sm bg-sunken px-3 py-2.5">
        <p className="text-body-sm text-ink">{ta("admin.set.orders.unpaid", { mins: value.unpaidCancelMinutes })}</p>
        <p className="text-caption text-ink-3">{ta("admin.set.orders.unpaidHint")}</p>
      </div>
    </SectionForm>
  );
}

// One-hour delivery ---------------------------------------------------------------------------------------------

export function ExpressForm({ value, orders }: { value: ExpressSettings; orders: OrderSettings }) {
  return (
    <SectionForm
      id="form-express"
      onSave={async (f) => {
        // Same settings row as the Delivery page (admin.delivery.saveExpressSettings): hours stay as they are.
        await clientApi.admin.delivery.saveExpressSettings({
          hours: value.hours,
          lastOrderMin: value.lastOrderMin,
          atRiskMinutes: value.atRiskMinutes,
          acceptMinutes: int(f, "accept"),
          packMinutes: int(f, "pack"),
          maxPrepMinutes: int(f, "maxPrep"),
          cancelGraceMinutes: int(f, "grace"),
        });
        const offer = str(f, "lateOffer");
        if (offer !== orders.lateDeliveryOffer)
          await clientApi.admin.platform.saveOrders({ sellerAcceptMinutes: orders.sellerAcceptMinutes, lateDeliveryOffer: offer });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="x-accept" label={ta("admin.set.express.accept")} hint={ta("admin.set.express.acceptHint")}>
          <NumberInput id="x-accept" name="accept" value={value.acceptMinutes} min={1} max={30} hint />
        </Field>
        <Field id="x-pack" label={ta("admin.set.express.pack")} hint={ta("admin.set.express.packHint")}>
          <NumberInput id="x-pack" name="pack" value={value.packMinutes} min={1} max={45} hint />
        </Field>
        <Field id="x-prep" label={ta("admin.set.express.maxPrep")} hint={ta("admin.set.express.maxPrepHint")}>
          <NumberInput id="x-prep" name="maxPrep" value={value.maxPrepMinutes} min={0} max={60} hint />
        </Field>
        <Field id="x-grace" label={ta("admin.set.express.grace")} hint={ta("admin.set.express.graceHint")}>
          <NumberInput id="x-grace" name="grace" value={value.cancelGraceMinutes} min={0} max={60} hint />
        </Field>
      </div>
      <Field id="x-offer" label={ta("admin.set.express.lateOffer")} hint={ta("admin.set.express.lateOfferHint")}>
        <textarea id="x-offer" name="lateOffer" rows={2} maxLength={300} defaultValue={orders.lateDeliveryOffer} placeholder={ta("admin.set.express.lateOfferEmpty")} aria-describedby="x-offer-hint" className={`${inputClass} h-auto py-2.5`} />
      </Field>
    </SectionForm>
  );
}

// Apps & maintenance ----------------------------------------------------------------------------------------------

export function AppsForm({ value }: { value: AppSettings }) {
  const plat = (f: FormData, a: "customer" | "seller", p: "ios" | "android") => ({
    minVersion: str(f, `${a}-${p}-min`),
    storeUrl: str(f, `${a}-${p}-url`),
  });
  return (
    <SectionForm
      id="form-apps"
      onSave={(f) =>
        clientApi.admin.platform.saveApps({
          customer: { ios: plat(f, "customer", "ios"), android: plat(f, "customer", "android") },
          seller: { ios: plat(f, "seller", "ios"), android: plat(f, "seller", "android") },
          maintenance: { on: f.get("mOn") === "on", message: str(f, "mMessage") },
        })
      }
    >
      <div className="grid gap-5 2xl:grid-cols-2">
        {(["customer", "seller"] as const).map((a) => (
          <fieldset key={a} className="min-w-0 rounded-sm border border-line p-4">
            <legend className="px-1 text-body-sm font-semibold text-ink">{ta(a === "customer" ? "admin.set.apps.customer" : "admin.set.apps.seller")}</legend>
            <div className="flex flex-col gap-4">
              {(["android", "ios"] as const).map((p) => (
                <div key={p} className="grid gap-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
                  <Field id={`${a}-${p}-min`} label={`${ta(p === "ios" ? "admin.set.apps.ios" : "admin.set.apps.android")}: ${ta("admin.set.apps.minVersion").toLowerCase()}`}>
                    <input id={`${a}-${p}-min`} name={`${a}-${p}-min`} inputMode="decimal" placeholder="1.0.0" maxLength={20} defaultValue={value[a][p].minVersion} className={`${inputClass} num`} />
                  </Field>
                  <Field id={`${a}-${p}-url`} label={ta("admin.set.apps.storeUrl")}>
                    <input id={`${a}-${p}-url`} name={`${a}-${p}-url`} type="url" inputMode="url" placeholder="https://" maxLength={300} defaultValue={value[a][p].storeUrl} className={inputClass} />
                  </Field>
                </div>
              ))}
              <p className="text-caption text-ink-3">{ta("admin.set.apps.minVersionHint")} {ta("admin.set.apps.storeUrlHint")}</p>
            </div>
          </fieldset>
        ))}
      </div>
      <Group title={ta("admin.set.apps.maintenanceTitle")}>
        <Toggle id="a-mon" name="mOn" checked={value.maintenance.on} label={ta("admin.set.apps.maintenanceOn")} hint={ta("admin.set.apps.maintenanceOnHint")} />
        <Field id="a-msg" label={ta("admin.set.apps.message")} hint={ta("admin.set.apps.messageHint")}>
          <input id="a-msg" name="mMessage" maxLength={200} defaultValue={value.maintenance.message} aria-describedby="a-msg-hint" className={inputClass} />
        </Field>
      </Group>
    </SectionForm>
  );
}

// Feature flags ---------------------------------------------------------------------------------------------------

const roleLabel = (r: string) => (FLAG_ROLES.includes(r as never) ? ta(`admin.set.flags.role.${r}` as "admin.set.flags.role.guest") : r);
const platformLabel = (p: string) =>
  ["web", "ios", "android"].includes(p) ? ta(`admin.set.flags.platform.${p}` as "admin.set.flags.platform.web") : p;

function conditions(f: FeatureFlagRow): string[] {
  const out: string[] = [];
  if (f.roles.length) out.push(ta("admin.set.flags.cond.roles", { list: f.roles.map(roleLabel).join(", ") }));
  if (f.localities.length) out.push(ta("admin.set.flags.cond.localities", { list: f.localities.join(", ") }));
  if (f.platforms.length) out.push(ta("admin.set.flags.cond.platforms", { list: f.platforms.map(platformLabel).join(", ") }));
  if (f.minAppVersion) out.push(ta("admin.set.flags.cond.version", { version: f.minAppVersion }));
  if (f.percentage !== null) out.push(ta("admin.set.flags.cond.percentage", { percent: f.percentage }));
  return out;
}

function FlagDialog({
  flag,
  localities,
  dialogRef,
  onDone,
}: {
  flag: FeatureFlagRow | null;
  localities: string[];
  dialogRef: RefObject<HTMLDialogElement | null>;
  onDone: () => void;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useBackdropClose(dialogRef);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pct = str(f, "percentage");
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.flags.save({
        isNew: !flag,
        flag: {
          key: flag?.key ?? str(f, "key"),
          description: str(f, "description"),
          enabled: f.get("enabled") === "on",
          roles: f.getAll("roles").map(String) as (typeof FLAG_ROLES)[number][],
          localities: f.getAll("localities").map(String),
          platforms: f.getAll("platforms").map(String) as ("web" | "ios" | "android")[],
          minAppVersion: str(f, "minAppVersion"),
          percentage: pct === "" ? null : Math.round(Number(pct)),
        },
      });
      dialogRef.current?.close();
      toast(ta("admin.set.flags.savedToast"));
      onDone();
    } catch (err) {
      setError(errorMessage(err, ta("admin.set.saveFailed")));
    } finally {
      setBusy(false);
    }
  }
  const check = "flex min-h-11 cursor-pointer items-center gap-2 rounded-sm border border-line px-3 text-body-sm has-[:checked]:border-navy has-[:checked]:bg-navy-subtle";
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-t`}
      className="max-w-xl m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-md border border-line bg-surface p-0 text-ink shadow-e2"
    >
      <form key={flag?.key ?? "new"} noValidate onSubmit={submit} className="flex flex-col gap-4 p-5">
        <h2 id={`${id}-t`} className="text-h3 font-semibold">
          {flag ? ta("admin.set.flags.dialogEdit", { key: flag.key }) : ta("admin.set.flags.dialogNew")}
        </h2>
        {!flag ? (
          <Field id={`${id}-k`} label={ta("admin.set.flags.key")} hint={ta("admin.set.flags.keyHint")}>
            <input id={`${id}-k`} name="key" required pattern="[a-z][a-z0-9_]*" maxLength={60} spellCheck={false} autoComplete="off" aria-describedby={`${id}-k-hint`} className={`${inputClass} font-mono`} />
          </Field>
        ) : null}
        <Field id={`${id}-d`} label={ta("admin.set.flags.description")}>
          <input id={`${id}-d`} name="description" maxLength={200} defaultValue={flag?.description ?? ""} className={inputClass} />
        </Field>
        <Toggle id={`${id}-e`} name="enabled" checked={flag?.enabled ?? false} label={ta("admin.set.flags.enabled")} hint={ta("admin.set.flags.enabledHint")} />
        <p className="text-body-sm font-semibold">{ta("admin.set.flags.conditions")}</p>
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-body-sm font-medium">{ta("admin.set.flags.roles")}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {FLAG_ROLES.map((r) => (
              <label key={r} className={check}>
                <input type="checkbox" name="roles" value={r} defaultChecked={flag?.roles.includes(r)} className="size-4 shrink-0 accent-navy" />
                <span className="min-w-0 truncate">{roleLabel(r)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-body-sm font-medium">{ta("admin.set.flags.localities")}</legend>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            {localities.map((l) => (
              <label key={l} className={check}>
                <input type="checkbox" name="localities" value={l} defaultChecked={flag?.localities.includes(l)} className="size-4 shrink-0 accent-navy" />
                <span className="min-w-0 truncate">{l}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-body-sm font-medium">{ta("admin.set.flags.platforms")}</legend>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
            {(["web", "ios", "android"] as const).map((p) => (
              <label key={p} className={check}>
                <input type="checkbox" name="platforms" value={p} defaultChecked={flag?.platforms.includes(p)} className="size-4 shrink-0 accent-navy" />
                <span className="min-w-0 truncate">{platformLabel(p)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-v`} label={ta("admin.set.flags.minVersion")} hint={ta("admin.set.flags.minVersionHint")}>
            <input id={`${id}-v`} name="minAppVersion" inputMode="decimal" maxLength={20} placeholder="1.0.0" defaultValue={flag?.minAppVersion ?? ""} aria-describedby={`${id}-v-hint`} className={`${inputClass} num`} />
          </Field>
          <Field id={`${id}-p`} label={ta("admin.set.flags.percentage")} hint={ta("admin.set.flags.percentageHint")}>
            <input id={`${id}-p`} name="percentage" type="number" inputMode="numeric" min={0} max={100} defaultValue={flag?.percentage ?? ""} aria-describedby={`${id}-p-hint`} className={`${inputClass} num`} />
          </Field>
        </div>
        {error ? (
          <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          <Button type="button" variant="secondary" onClick={() => dialogRef.current?.close()}>
            {ta("admin.set.flags.cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {flag ? ta("admin.set.flags.saveEdit") : ta("admin.set.flags.saveNew")}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

export function FlagsManager({ flags, localities }: { flags: FeatureFlagRow[]; localities: string[] }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<FeatureFlagRow | null>(null);
  const open = (f: FeatureFlagRow | null) => {
    setEditing(f);
    requestAnimationFrame(() => ref.current?.showModal());
  };
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button variant="secondary" onClick={() => open(null)}>
          <Plus size={18} aria-hidden />
          {ta("admin.set.flags.add")}
        </Button>
      </div>
      {flags.length === 0 ? (
        <div className="rounded-sm border border-dashed border-line">
          <Empty title={ta("admin.set.flags.empty")} body={ta("admin.set.flags.emptyBody")} />
        </div>
      ) : (
        <ul className="divide-y divide-line rounded-sm border border-line">
          {flags.map((f) => {
            const conds = conditions(f);
            return (
              <li key={f.key} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <code className="font-mono text-body-sm font-semibold break-all text-ink">{f.key}</code>
                    <Chip tone={f.enabled ? "success" : "neutral"}>{f.enabled ? ta("admin.set.flags.on") : ta("admin.set.flags.off")}</Chip>
                  </p>
                  {f.description ? <p className="text-body-sm text-ink-2">{f.description}</p> : null}
                  <p className="text-caption text-ink-3">
                    {(conds.length ? conds : [ta("admin.set.flags.everyone")]).join(" · ")} · {ta("admin.set.flags.updated", { when: ago(f.updatedAt) })}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => open(f)}>
                    <PencilSimple size={16} aria-hidden />
                    {ta("admin.set.flags.edit")}
                    <span className="sr-only"> {ta("admin.set.flags.editSr", { key: f.key })}</span>
                  </Button>
                  <ConfirmDialog
                    trigger={{ label: ta("admin.set.flags.remove"), variant: "ghost" }}
                    title={ta("admin.set.flags.removeTitle", { key: f.key })}
                    body={ta("admin.set.flags.removeBody")}
                    confirmLabel={ta("admin.set.flags.remove")}
                    destructive
                    reason="required"
                    done={ta("admin.set.flags.removed")}
                    onConfirm={(reason) => clientApi.admin.flags.remove({ key: f.key, reason: reason ?? "" })}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <FlagDialog flag={editing} localities={localities} dialogRef={ref} onDone={() => router.refresh()} />
    </div>
  );
}
