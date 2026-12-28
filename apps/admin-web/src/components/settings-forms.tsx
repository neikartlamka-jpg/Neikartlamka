"use client";

import { ta } from "@toumun/i18n/admin";
import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { PencilSimple } from "@phosphor-icons/react";
import type { AdminSettings, StoreDeliveryRow } from "@toumun/contracts";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { toast } from "./toast";

const rupeesIn = (v: FormDataEntryValue | null) =>
  Math.round(Number(String(v ?? "").replace(/[,₹\s]/g, "")) * 100);
const rupeesOut = (p: number | null) => (p === null ? "" : String(p / 100));

function RupeeInput(props: {
  id: string;
  name: string;
  defaultValue: string;
  placeholder?: string;
  describedBy?: string;
}) {
  return (
    <div className="flex">
      <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
        ₹
      </span>
      <input
        id={props.id}
        name={props.name}
        inputMode="decimal"
        defaultValue={props.defaultValue}
        placeholder={props.placeholder}
        aria-describedby={props.describedBy}
        className={`${inputClass} num rounded-l-none`}
      />
    </div>
  );
}

/** One shop's delivery charge, edited in place. Customers see the new charge at their next checkout. */
function DeliveryRow({ row }: { row: StoreDeliveryRow }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const fee = rupeesIn(f.get("fee"));
    const freeRaw = String(f.get("free") ?? "").trim();
    const free = freeRaw ? rupeesIn(freeRaw) : null;
    if (
      !Number.isFinite(fee) ||
      fee < 0 ||
      (free !== null && (!Number.isFinite(free) || free < 0))
    ) {
      setError(ta("admin.delivery.amountError"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.updateStoreDelivery({
        storeId: row.storeId,
        deliveryFeePaise: fee,
        freeDeliveryAbovePaise: free,
      });
      toast(ta("admin.settings.delivery.saved", { name: row.name }));
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  if (!editing) {
    return (
      <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
        {/* Phones: the shop on its own line, then charge, free-above and Change. */}
        <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
          <p className="truncate text-body-sm font-medium">{row.name}</p>
          <p className="text-caption text-ink-3">
            {ta("admin.settings.delivery.radius", {
              locality: row.locality,
              km: (row.deliveryRadiusM / 1000).toFixed(1),
            })}
          </p>
        </div>
        <p className="num text-body-sm font-medium sm:w-24 sm:text-right">
          {row.deliveryFeePaise ? money(row.deliveryFeePaise) : ta("admin.delivery.free")}
        </p>
        <p className="num flex-1 text-caption text-ink-3 sm:w-36 sm:flex-none sm:text-right">
          {row.freeDeliveryAbovePaise !== null
            ? ta("admin.delivery.freeAboveAmount", { amount: money(row.freeDeliveryAbovePaise) })
            : ta("admin.delivery.neverFree")}
        </p>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="-mr-3 inline-flex h-9 items-center gap-1.5 rounded-sm px-3 text-body-sm text-navy hover:bg-navy-subtle sm:mr-0"
          aria-label={ta("admin.settings.delivery.changeFor", { name: row.name })}
        >
          <PencilSimple size={16} aria-hidden /> {ta("admin.delivery.change")}
        </button>
      </li>
    );
  }
  const id = `d-${row.storeId}`;
  return (
    <li className="bg-navy-subtle/40 px-4 py-3">
      <form onSubmit={save} className="flex flex-col gap-3">
        <p className="text-body-sm font-semibold">{row.name}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id={`${id}-fee`} label={ta("admin.settings.delivery.fee")}>
            <RupeeInput
              id={`${id}-fee`}
              name="fee"
              defaultValue={rupeesOut(row.deliveryFeePaise)}
            />
          </Field>
          <Field
            id={`${id}-free`}
            label={ta("admin.delivery.freeAbove")}
            hint={ta("admin.delivery.freeHint")}
          >
            <RupeeInput
              id={`${id}-free`}
              name="free"
              defaultValue={rupeesOut(row.freeDeliveryAbovePaise)}
              placeholder={ta("admin.delivery.freePlaceholder")}
              describedBy={`${id}-free-hint`}
            />
          </Field>
        </div>
        {error ? (
          <p role="alert" className="text-body-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button type="submit" size="sm" loading={busy}>
            {ta("admin.settings.delivery.save")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            {ta("admin.common.cancel")}
          </Button>
        </div>
      </form>
    </li>
  );
}

export function DeliveryCharges({ rows }: { rows: StoreDeliveryRow[] }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <DeliveryRow key={r.storeId} row={r} />
      ))}
    </ul>
  );
}

function SettingsForm({
  children,
  onSave,
  saveLabel,
}: {
  children: ReactNode;
  onSave: (f: FormData) => Promise<unknown>;
  saveLabel: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSave(new FormData(e.currentTarget));
          toast(ta("admin.settings.saved"));
          router.refresh();
        } catch (err) {
          setError(errorMessage(err, ta("admin.settings.saveFailed")));
        } finally {
          setBusy(false);
        }
      }}
      className="flex flex-col gap-4"
    >
      {children}
      {error ? (
        <p role="alert" className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" loading={busy}>
          {saveLabel}
        </Button>
      </div>
    </form>
  );
}

export function CodForm({ cod }: { cod: AdminSettings["cod"] }) {
  const n = (f: FormData, k: string) => Number(f.get(k) ?? 0);
  return (
    <SettingsForm
      saveLabel={ta("admin.settings.cod.save")}
      onSave={(f) =>
        clientApi.admin.updateCod({
          enabled: f.get("enabled") === "on",
          maxOrderPaise: rupeesIn(f.get("max")),
          feePaise: rupeesIn(f.get("fee")),
          newAccountDays: n(f, "newDays"),
          maxOpenCodOrdersForNewAccounts: n(f, "newOpen"),
          blockAfterRefusals: n(f, "refusals"),
        })
      }
    >
      <div className="flex items-start gap-3 rounded-sm border border-line p-3">
        <input
          id="cod-enabled"
          type="checkbox"
          name="enabled"
          defaultChecked={cod.enabled}
          aria-describedby="cod-enabled-hint"
          className="mt-0.5 size-5 accent-navy"
        />
        <div>
          <label htmlFor="cod-enabled" className="block text-body-sm font-medium">
            {ta("admin.settings.cod.enabled")}
          </label>
          <p id="cod-enabled-hint" className="text-caption text-ink-3">
            {ta("admin.settings.cod.enabledHint")}
          </p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="cod-max" label={ta("admin.settings.cod.max")}>
          <RupeeInput id="cod-max" name="max" defaultValue={rupeesOut(cod.maxOrderPaise)} />
        </Field>
        <Field id="cod-fee" label={ta("admin.settings.cod.fee")}>
          <RupeeInput id="cod-fee" name="fee" defaultValue={rupeesOut(cod.feePaise)} />
        </Field>
        <Field id="cod-new" label={ta("admin.settings.cod.newDays")}>
          <input
            id="cod-new"
            name="newDays"
            type="number"
            min={0}
            max={365}
            defaultValue={cod.newAccountDays}
            className={`${inputClass} num`}
          />
        </Field>
        <Field id="cod-open" label={ta("admin.settings.cod.newOpen")}>
          <input
            id="cod-open"
            name="newOpen"
            type="number"
            min={0}
            max={20}
            defaultValue={cod.maxOpenCodOrdersForNewAccounts}
            className={`${inputClass} num`}
          />
        </Field>
        <Field
          id="cod-ref"
          label={ta("admin.settings.cod.refusals")}
          hint={ta("admin.settings.cod.refusalsHint")}
        >
          <input
            id="cod-ref"
            name="refusals"
            type="number"
            min={1}
            max={20}
            defaultValue={cod.blockAfterRefusals}
            aria-describedby="cod-ref-hint"
            className={`${inputClass} num`}
          />
        </Field>
      </div>
    </SettingsForm>
  );
}

export function PlatformForm({ platform }: { platform: AdminSettings["platform"] }) {
  const g = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
  const fields: [keyof AdminSettings["platform"], string, string?][] = [
    [
      "legalName",
      ta("admin.settings.platform.legalName"),
      ta("admin.settings.platform.legalNameHint"),
    ],
    [
      "grievanceOfficer",
      ta("admin.settings.platform.grievanceOfficer"),
      ta("admin.settings.platform.grievanceOfficerHint"),
    ],
    ["supportPhone", ta("admin.settings.platform.supportPhone")],
    ["supportEmail", ta("admin.settings.platform.supportEmail")],
    ["address", ta("admin.settings.platform.address")],
  ];
  return (
    <SettingsForm
      saveLabel={ta("admin.settings.platform.save")}
      onSave={(f) =>
        clientApi.admin.updatePlatform({
          legalName: g(f, "legalName"),
          grievanceOfficer: g(f, "grievanceOfficer"),
          supportPhone: g(f, "supportPhone"),
          supportEmail: g(f, "supportEmail"),
          address: g(f, "address"),
        })
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map(([k, label, hint]) => (
          <Field
            key={k}
            id={`pf-${k}`}
            label={label}
            hint={hint}
            className={k === "address" ? "sm:col-span-2" : undefined}
          >
            <input
              id={`pf-${k}`}
              name={k}
              defaultValue={platform[k]}
              aria-describedby={hint ? `pf-${k}-hint` : undefined}
              className={inputClass}
              type={k === "supportEmail" ? "email" : "text"}
            />
          </Field>
        ))}
      </div>
    </SettingsForm>
  );
}

/** Who is e-mailed about every sale and operations alert. Empty → the server's ADMIN_ALERT_EMAILS list. */
export function AlertRecipientsForm({ value }: { value: AdminSettings["alertRecipients"] }) {
  const hint = value.serverFallback.length
    ? ta("admin.settings.alerts.hintServer", { emails: value.serverFallback.join(", ") })
    : ta("admin.settings.alerts.hintNone");
  return (
    <SettingsForm
      saveLabel={ta("admin.settings.alerts.save")}
      onSave={(f) =>
        clientApi.admin.updateAlertRecipients({
          emails: String(f.get("emails") ?? "")
            .split(/[\s,;]+/)
            .map((e) => e.trim())
            .filter(Boolean),
        })
      }
    >
      <Field id="alert-emails" label={ta("admin.settings.alerts.label")} hint={hint}>
        <textarea
          id="alert-emails"
          name="emails"
          rows={4}
          defaultValue={value.emails.join("\n")}
          aria-describedby="alert-emails-hint"
          className={`${inputClass} h-auto py-2`}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
    </SettingsForm>
  );
}

/** SMS template ids (MSG91, each tied to a DLT-registered template) and the WhatsApp template name. */
export function MessageTemplatesForm({ rows }: { rows: AdminSettings["messageTemplates"] }) {
  const key = (r: (typeof rows)[number]) => `${r.channel}-${r.code.replace(/\W/g, "-")}`;
  return (
    <SettingsForm
      saveLabel={ta("admin.settings.templates.save")}
      onSave={(f) =>
        clientApi.admin.updateMessageTemplates({
          templates: rows.map((r) => ({
            code: r.code,
            channel: r.channel,
            templateId: String(f.get(`${key(r)}-id`) ?? "").trim(),
            dltTemplateId: r.channel === "sms" ? String(f.get(`${key(r)}-dlt`) ?? "").trim() : "",
          })),
        })
      }
    >
      <ul className="flex flex-col divide-y divide-line rounded-sm border border-line">
        {rows.map((r) => {
          const id = key(r);
          const vars = r.variables.map((v) => `##${v}##`).join(", ");
          const hint = r.serverFallback
            ? ta("admin.settings.templates.hintFallback", { vars, fallback: r.serverFallback })
            : ta("admin.settings.templates.hintNone", { vars });
          return (
            <li key={id} className="grid gap-3 p-3 sm:grid-cols-2">
              <Field
                id={`${id}-id`}
                label={ta(
                  r.channel === "whatsapp"
                    ? "admin.settings.templates.whatsappLabel"
                    : "admin.settings.templates.smsLabel",
                  { label: r.label },
                )}
                hint={hint}
              >
                <input
                  id={`${id}-id`}
                  name={`${id}-id`}
                  defaultValue={r.templateId ?? ""}
                  placeholder={r.serverFallback ?? ""}
                  aria-describedby={`${id}-id-hint`}
                  className={`${inputClass} font-mono`}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              {r.channel === "sms" ? (
                <Field
                  id={`${id}-dlt`}
                  label={ta("admin.settings.templates.dlt")}
                  hint={ta("admin.settings.templates.dltHint")}
                >
                  <input
                    id={`${id}-dlt`}
                    name={`${id}-dlt`}
                    inputMode="numeric"
                    defaultValue={r.dltTemplateId ?? ""}
                    aria-describedby={`${id}-dlt-hint`}
                    className={`${inputClass} num`}
                    autoComplete="off"
                  />
                </Field>
              ) : null}
            </li>
          );
        })}
      </ul>
    </SettingsForm>
  );
}
