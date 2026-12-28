"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { PencilSimple, Plus } from "@phosphor-icons/react";
import type { DeliveryFeeRule, DeliveryFeeScope } from "@toumun/contracts";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { Chip } from "./ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { dateTime, money } from "@/lib/format";
import { isoToLocalInput } from "./delivery/shared";
import { toast } from "./toast";

type Option = { id: string; name: string };

const rupeesIn = (v: FormDataEntryValue | null) =>
  Math.round(Number(String(v ?? "").replace(/[,₹\s]/g, "")) * 100);
const rupeesOut = (p: number | null | undefined) => (p == null ? "" : String(p / 100));

const SCOPE_LABEL: Record<DeliveryFeeScope, string> = {
  platform: ta("admin.delivery.scope.platform"),
  zone: ta("admin.delivery.scope.zone"),
  store: ta("admin.delivery.scope.store"),
};

const target = (r: DeliveryFeeRule) =>
  r.scope === "platform"
    ? ta("admin.delivery.target.platform")
    : r.scope === "zone"
      ? (r.zoneName ?? ta("admin.delivery.target.zone"))
      : (r.storeName ?? ta("admin.delivery.target.store"));

/** Add or change one rule. One active rule per target: saving an active rule switches off the older one. */
function RuleForm({
  rule,
  zones,
  stores,
  onDone,
}: {
  rule: DeliveryFeeRule | null;
  zones: Option[];
  stores: Option[];
  onDone: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [scope, setScope] = useState<DeliveryFeeScope>(rule?.scope ?? "platform");
  const [now] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const fee = rupeesIn(f.get("fee"));
    const freeRaw = String(f.get("free") ?? "").trim();
    const free = freeRaw ? rupeesIn(freeRaw) : null;
    if (!Number.isFinite(fee) || fee < 0 || (free !== null && (!Number.isFinite(free) || free < 0)))
      return setError(ta("admin.delivery.amountError"));
    const zoneId = scope === "zone" ? String(f.get("zone") ?? "") || null : null;
    const storeId = scope === "store" ? String(f.get("store") ?? "") || null : null;
    if (scope === "zone" && !zoneId) return setError(ta("admin.delivery.zoneError"));
    if (scope === "store" && !storeId) return setError(ta("admin.delivery.storeError"));
    const perKmRaw = String(f.get("perKm") ?? "").trim();
    const perKm = perKmRaw ? rupeesIn(perKmRaw) : null;
    const includedKm =
      perKm === null ? 0 : Number(String(f.get("includedKm") ?? "0").trim() || "0");
    if (perKm !== null && (!Number.isFinite(perKm) || perKm < 0 || perKm > 10_000))
      return setError(ta("admin.delivery.fees.perKmError"));
    if (!Number.isInteger(includedKm) || includedKm < 0 || includedKm > 50)
      return setError(ta("admin.delivery.fees.includedKmError"));
    const startRaw = String(f.get("validFrom") ?? "").trim();
    const start = startRaw ? new Date(startRaw) : null;
    if (start && Number.isNaN(start.getTime()))
      return setError(ta("admin.delivery.fees.startError"));
    // A start that has already passed (editing an old rule) means "now": the API never back-dates a rule.
    const validFrom = start && start.getTime() > Date.now() ? start.toISOString() : undefined;
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.saveDeliveryFeeRule({
        ...(rule ? { id: rule.id } : {}),
        scope,
        zoneId,
        storeId,
        feePaise: fee,
        freeAbovePaise: free,
        perKmPaise: perKm,
        includedKm,
        ...(validFrom ? { validFrom } : {}),
        active: f.get("active") === "on",
      });
      toast(rule ? ta("admin.delivery.saved") : ta("admin.delivery.added"));
      onDone();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const select = `${inputClass} h-11`;
  return (
    <form onSubmit={save} className="flex flex-col gap-3 bg-navy-subtle/40 px-4 py-3">
      <p className="text-body-sm font-semibold">
        {rule ? ta("admin.delivery.changeRule") : ta("admin.delivery.newRule")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`${id}-scope`} label={ta("admin.delivery.appliesTo")}>
          <select
            id={`${id}-scope`}
            value={scope}
            onChange={(e) => setScope(e.target.value as DeliveryFeeScope)}
            className={select}
          >
            <option value="platform">{ta("admin.delivery.option.platform")}</option>
            <option value="zone" disabled={!zones.length}>
              {ta("admin.delivery.option.zone")}
            </option>
            <option value="store">{ta("admin.delivery.option.store")}</option>
          </select>
        </Field>
        {scope === "zone" ? (
          <Field id={`${id}-zone`} label={ta("admin.delivery.scope.zone")}>
            <select
              id={`${id}-zone`}
              name="zone"
              defaultValue={rule?.zoneId ?? ""}
              className={select}
            >
              <option value="" disabled>
                {ta("admin.delivery.chooseZone")}
              </option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </select>
          </Field>
        ) : scope === "store" ? (
          <Field id={`${id}-store`} label={ta("admin.delivery.shop")}>
            <select
              id={`${id}-store`}
              name="store"
              defaultValue={rule?.storeId ?? ""}
              className={select}
            >
              <option value="" disabled>
                {ta("admin.delivery.chooseShop")}
              </option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <div />
        )}
        <Field id={`${id}-fee`} label={ta("admin.delivery.fee")}>
          <div className="flex">
            <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
              ₹
            </span>
            <input
              id={`${id}-fee`}
              name="fee"
              inputMode="decimal"
              defaultValue={rupeesOut(rule?.feePaise ?? null)}
              placeholder={ta("admin.delivery.feePlaceholder")}
              className={`${inputClass} num rounded-l-none`}
            />
          </div>
        </Field>
        <Field
          id={`${id}-free`}
          label={ta("admin.delivery.freeAbove")}
          hint={ta("admin.delivery.freeHint")}
        >
          <div className="flex">
            <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
              ₹
            </span>
            <input
              id={`${id}-free`}
              name="free"
              inputMode="decimal"
              defaultValue={rupeesOut(rule?.freeAbovePaise)}
              placeholder={ta("admin.delivery.freePlaceholder")}
              aria-describedby={`${id}-free-hint`}
              className={`${inputClass} num rounded-l-none`}
            />
          </div>
        </Field>
        <Field
          id={`${id}-perkm`}
          label={ta("admin.delivery.fees.perKm")}
          hint={ta("admin.delivery.fees.perKmHint")}
        >
          <div className="flex">
            <span className="inline-flex h-11 items-center rounded-l-sm border border-r-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
              ₹
            </span>
            <input
              id={`${id}-perkm`}
              name="perKm"
              inputMode="decimal"
              defaultValue={rupeesOut(rule?.perKmPaise ?? null)}
              placeholder={ta("admin.delivery.fees.perKmPlaceholder")}
              aria-describedby={`${id}-perkm-hint`}
              className={`${inputClass} num min-w-0 rounded-none`}
            />
            <span className="inline-flex h-11 items-center rounded-r-sm border border-l-0 border-control bg-sunken px-3 text-body-sm whitespace-nowrap text-ink-2">
              {ta("admin.delivery.fees.perKmUnit")}
            </span>
          </div>
        </Field>
        <Field
          id={`${id}-incl`}
          label={ta("admin.delivery.fees.includedKm")}
          hint={ta("admin.delivery.fees.includedKmHint")}
        >
          <div className="flex">
            <input
              id={`${id}-incl`}
              name="includedKm"
              inputMode="numeric"
              defaultValue={String(rule?.includedKm ?? 0)}
              aria-describedby={`${id}-incl-hint`}
              className={`${inputClass} num min-w-0 rounded-r-none`}
            />
            <span className="inline-flex h-11 items-center rounded-r-sm border border-l-0 border-control bg-sunken px-3 text-body-sm text-ink-2">
              {ta("admin.delivery.fees.km")}
            </span>
          </div>
        </Field>
        <Field
          id={`${id}-from`}
          label={ta("admin.delivery.fees.start")}
          hint={ta("admin.delivery.fees.startHint")}
          className="sm:col-span-2"
        >
          <input
            id={`${id}-from`}
            name="validFrom"
            type="datetime-local"
            defaultValue={
              rule?.validFrom && Date.parse(rule.validFrom) > now
                ? isoToLocalInput(rule.validFrom)
                : ""
            }
            aria-describedby={`${id}-from-hint`}
            className={`${inputClass} num sm:max-w-xs`}
          />
        </Field>
      </div>
      <label className="inline-flex min-h-11 items-center gap-2 text-body-sm">
        <input
          type="checkbox"
          name="active"
          defaultChecked={rule?.active ?? true}
          className="size-4 accent-navy"
        />
        {ta("admin.delivery.useNow")}
      </label>
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy}>
          {rule ? ta("admin.delivery.saveRule") : ta("admin.delivery.addRule")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          {ta("admin.common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Delivery charges set by NEIKart (phase1plan.md 9.7): a shop exception wins, then a zone rule, then the platform
 * rule; a shop with no rule keeps its own charge (listed below). Each order keeps the rule it was priced with.
 */
export function DeliveryRules({
  rules,
  zones,
  stores,
}: {
  rules: DeliveryFeeRule[];
  zones: Option[];
  stores: Option[];
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [now] = useState(() => Date.now());
  return (
    <div>
      {rules.length === 0 && editing !== "new" ? (
        <p className="px-4 py-3 text-body-sm text-ink-3">{ta("admin.delivery.empty")}</p>
      ) : null}
      <ul className="divide-y divide-line">
        {rules.map((r) =>
          editing === r.id ? (
            <li key={r.id}>
              <RuleForm rule={r} zones={zones} stores={stores} onDone={() => setEditing(null)} />
            </li>
          ) : (
            <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <div className="min-w-0 flex-1 max-sm:basis-full">
                <p className="truncate text-body-sm font-medium">{target(r)}</p>
                <p className="text-caption text-ink-3">{SCOPE_LABEL[r.scope]}</p>
              </div>
              <Chip tone={r.active ? "success" : "neutral"}>
                {r.active ? ta("admin.delivery.inUse") : ta("admin.delivery.off")}
              </Chip>
              <p className="num w-24 text-right text-body-sm font-medium">
                {r.feePaise ? money(r.feePaise) : ta("admin.delivery.free")}
              </p>
              <div className="num w-44 text-right text-caption text-ink-3 max-sm:w-auto max-sm:text-left">
                <p>
                  {r.freeAbovePaise !== null
                    ? ta("admin.delivery.freeAboveAmount", { amount: money(r.freeAbovePaise) })
                    : ta("admin.delivery.neverFree")}
                </p>
                {r.perKmPaise !== null ? (
                  <p>
                    {ta("admin.delivery.fees.perKmLine", {
                      amount: money(r.perKmPaise),
                      km: r.includedKm,
                    })}
                  </p>
                ) : null}
                {r.validFrom && Date.parse(r.validFrom) > now ? (
                  <p className="font-medium text-warning">
                    {ta("admin.delivery.fees.startsAt", { when: dateTime(r.validFrom) })}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setEditing(r.id)}
                className="inline-flex h-9 items-center gap-1.5 rounded-sm px-3 text-body-sm text-navy hover:bg-navy-subtle"
                aria-label={ta("admin.delivery.changeFor", { target: target(r) })}
              >
                <PencilSimple size={16} aria-hidden /> {ta("admin.delivery.change")}
              </button>
            </li>
          ),
        )}
      </ul>
      <div className="border-t border-line">
        {editing === "new" ? (
          <RuleForm rule={null} zones={zones} stores={stores} onDone={() => setEditing(null)} />
        ) : (
          <div className="px-4 py-3">
            <Button size="sm" variant="secondary" onClick={() => setEditing("new")}>
              <Plus size={16} aria-hidden /> {ta("admin.delivery.addRule")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
