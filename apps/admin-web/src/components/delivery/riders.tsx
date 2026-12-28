"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Motorcycle, Phone, UserPlus, X } from "@phosphor-icons/react";
import type { AdminDeliveryRider, AdminRiderDetail } from "@toumun/contracts";
import { Button, buttonClass, cn, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ago, money, time } from "@/lib/format";
import { ConfirmDialog } from "../confirm-dialog";
import { SwitchButton } from "../notifications-ui";
import { toast } from "../toast";
import { Chip, Empty, Monogram } from "../ui";
import { indianMobile } from "./shared";

type Zone = { id: string; name: string };

function ZonePicker({
  zones,
  picked,
  onChange,
  legend,
}: {
  zones: Zone[];
  picked: Set<string>;
  onChange: (s: Set<string>) => void;
  legend: string;
}) {
  if (!zones.length)
    return <p className="text-caption text-ink-3">{ta("admin.delivery.riders.noZones")}</p>;
  return (
    <fieldset>
      <legend className="mb-1.5 text-body-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {zones.map((z) => {
          const on = picked.has(z.id);
          return (
            <label
              key={z.id}
              className={cn(
                "inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 text-body-sm",
                on
                  ? "border-navy bg-navy-subtle font-medium text-navy"
                  : "border-line text-ink-2 hover:border-control",
              )}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={() => {
                  const n = new Set(picked);
                  if (on) n.delete(z.id);
                  else n.add(z.id);
                  onChange(n);
                }}
                className="size-4 accent-navy"
              />
              {z.name}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Adds a rider by phone number: they sign in to the rider app with that number. */
export function InviteRider({ zones }: { zones: Zone[] }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const phone = indianMobile(String(f.get("phone") ?? ""));
    if (!phone) return setError(ta("admin.delivery.riders.phoneError"));
    setBusy(true);
    setError(null);
    try {
      const r = await clientApi.admin.delivery.inviteRider({
        name: String(f.get("name") ?? "").trim(),
        phone,
        zoneIds: [...picked],
      });
      ref.current?.close();
      toast(
        r.created ? ta("admin.delivery.riders.invited") : ta("admin.delivery.riders.madeRider"),
      );
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant: "secondary", size: "sm" })}
        onClick={() => {
          setError(null);
          setPicked(new Set());
          ref.current?.showModal();
        }}
      >
        <UserPlus size={16} aria-hidden /> {ta("admin.delivery.riders.invite")}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        data-sheet="bottom"
        className="max-w-md m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        <form onSubmit={submit} className="flex flex-col">
          <div className="flex flex-col gap-4 px-5 pt-5">
            <div>
              <h2 id={`${id}-t`} className="text-h3 font-semibold">
                {ta("admin.delivery.riders.inviteTitle")}
              </h2>
              <p className="mt-1.5 text-body-sm text-ink-2">
                {ta("admin.delivery.riders.inviteBody")}
              </p>
            </div>
            <Field id={`${id}-n`} label={ta("admin.delivery.riders.name")}>
              <input
                id={`${id}-n`}
                name="name"
                required
                minLength={2}
                maxLength={80}
                autoComplete="off"
                className={inputClass}
              />
            </Field>
            <Field
              id={`${id}-p`}
              label={ta("admin.delivery.riders.phone")}
              hint={ta("admin.delivery.riders.phoneHint")}
            >
              <input
                id={`${id}-p`}
                name="phone"
                required
                type="tel"
                inputMode="tel"
                autoComplete="off"
                placeholder="98765 43210"
                aria-describedby={`${id}-p-hint`}
                className={cn(inputClass, "num")}
              />
            </Field>
            <ZonePicker
              zones={zones}
              picked={picked}
              onChange={setPicked}
              legend={ta("admin.delivery.riders.zones")}
            />
            {error ? (
              <p
                role="alert"
                className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
              >
                {error}
              </p>
            ) : null}
          </div>
          <div className="bg-head mt-5 flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={() => ref.current?.close()}>
              {ta("admin.common.cancel")}
            </Button>
            <Button type="submit" loading={busy}>
              {ta("admin.delivery.riders.inviteSubmit")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** One rider: today's jobs, cash, zones and switches. Loads when opened. */
function RiderPanel({
  rider,
  zones,
  onClose,
}: {
  rider: AdminDeliveryRider;
  zones: Zone[];
  onClose: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [detail, setDetail] = useState<AdminRiderDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set(rider.zones.map((z) => z.id)));
  const [active, setActive] = useState(rider.active);
  const [confirm, setConfirm] = useState<"save" | "off" | null>(null);
  useEffect(() => {
    let live = true;
    clientApi.admin.delivery
      .rider({ id: rider.id })
      .then((d) => live && setDetail(d))
      .catch((e: unknown) => live && setLoadError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [rider.id]);
  const zonesChanged =
    picked.size !== rider.zones.length || rider.zones.some((z) => !picked.has(z.id));
  const changed = zonesChanged || active !== rider.active;

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-3 border-b border-line px-5 py-4">
        <Monogram name={rider.name} className="size-10" />
        <div className="min-w-0 flex-1">
          <h2 id="rider-panel-title" className="truncate text-h3 font-semibold">
            {rider.name}
          </h2>
          <p className="num text-caption text-ink-3">{rider.phoneMasked ?? "—"}</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Chip tone={rider.active ? "success" : "neutral"}>
              {rider.active
                ? ta("admin.delivery.riders.active")
                : ta("admin.delivery.riders.inactive")}
            </Chip>
            <Chip tone={rider.onDuty ? "success" : "neutral"}>
              {rider.onDuty ? ta("admin.riders.onDuty") : ta("admin.riders.offDuty")}
            </Chip>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={ta("admin.delivery.riders.closePanel")}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-ink-3 hover:bg-sunken hover:text-ink"
        >
          <X size={18} aria-hidden />
        </button>
      </div>
      <div className="flex flex-col gap-5 px-5 py-4">
        <div className="flex flex-wrap gap-2">
          {rider.phone ? (
            <a
              href={`tel:${rider.phone}`}
              className={buttonClass({ variant: "secondary", size: "sm" })}
            >
              <Phone size={16} aria-hidden /> {ta("admin.delivery.live.callRider")}
            </a>
          ) : null}
          {rider.onDuty ? (
            <Button size="sm" variant="ghost" onClick={() => setConfirm("off")}>
              {ta("admin.delivery.riders.setOffDuty")}
            </Button>
          ) : null}
        </div>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [ta("admin.riders.deliveredToday"), String(rider.deliveredToday)],
            [ta("admin.riders.col.cashInHand"), money(rider.cashInHandPaise)],
            [ta("admin.delivery.riders.delivered30"), String(rider.delivered30d)],
            [
              ta("admin.delivery.riders.onTime30"),
              rider.onTimePercent30d === null ? "—" : `${rider.onTimePercent30d}%`,
            ],
          ].map(([l, v]) => (
            <div key={l} className="min-w-0 rounded-sm border border-line px-3 py-2">
              <dt className="truncate text-caption text-ink-3">{l}</dt>
              <dd className="num text-body font-semibold">{v}</dd>
            </div>
          ))}
        </dl>

        <section aria-labelledby={`${id}-jobs`}>
          <h3 id={`${id}-jobs`} className="mb-2 text-body-sm font-semibold">
            {ta("admin.delivery.riders.jobsToday")}
          </h3>
          {loadError ? (
            <p role="alert" className="text-body-sm text-danger">
              {loadError}
            </p>
          ) : !detail ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              <div className="skeleton h-10 rounded-sm" />
              <div className="skeleton h-10 rounded-sm" />
            </div>
          ) : detail.jobsToday.length === 0 ? (
            <p className="text-body-sm text-ink-3">{ta("admin.delivery.riders.noJobs")}</p>
          ) : (
            <ul className="divide-y divide-line rounded-sm border border-line">
              {detail.jobsToday.map((j) => (
                <li key={j.sellerOrderId} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/orders/${j.orderId}`}
                      className="num text-body-sm font-medium text-navy hover:underline"
                    >
                      {j.subOrderNo}
                    </Link>
                    <p className="truncate text-caption text-ink-3">
                      {j.storeName} → {j.dropLocality}
                      {j.deliveredAt
                        ? ` · ${ta("admin.delivery.riders.deliveredAt", { time: time(j.deliveredAt) })}`
                        : ""}
                    </p>
                  </div>
                  {j.codPaise ? (
                    <span className="num text-caption text-ink-2">{money(j.codPaise)}</span>
                  ) : null}
                  <Chip tone={j.deliveredAt ? "success" : "info"}>{j.statusLabel}</Chip>
                </li>
              ))}
            </ul>
          )}
        </section>

        {detail && detail.cash.length ? (
          <section aria-labelledby={`${id}-cash`}>
            <h3 id={`${id}-cash`} className="mb-2 text-body-sm font-semibold">
              {ta("admin.delivery.riders.cashTitle")}
            </h3>
            <ul className="divide-y divide-line rounded-sm border border-line">
              {detail.cash.map((c) => (
                <li
                  key={c.sellerOrderId}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-body-sm"
                >
                  <span className="num">{c.subOrderNo}</span>
                  <span className="text-caption text-ink-3">{ago(c.collectedAt)}</span>
                  <span className="num font-medium">{money(c.amountPaise)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <ZonePicker
          zones={zones}
          picked={picked}
          onChange={setPicked}
          legend={ta("admin.delivery.riders.zones")}
        />
        <div className="flex items-start gap-3">
          <SwitchButton
            id={`${id}-active`}
            checked={active}
            onChange={setActive}
            describedBy={`${id}-active-hint`}
          />
          <div>
            <label htmlFor={`${id}-active`} className="text-body-sm font-medium">
              {ta("admin.delivery.riders.activeLabel")}
            </label>
            <p id={`${id}-active-hint`} className="text-caption text-ink-3">
              {ta("admin.delivery.riders.activeHint")}
            </p>
          </div>
        </div>
      </div>
      <div className="bg-head flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
        <Button variant="ghost" onClick={onClose}>
          {ta("admin.common.cancel")}
        </Button>
        <Button disabled={!changed} onClick={() => setConfirm("save")}>
          {ta("admin.delivery.riders.saveChanges")}
        </Button>
      </div>
      <ConfirmDialog
        open={confirm === "save"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={ta("admin.delivery.riders.saveTitle", { name: rider.name })}
        body={
          active !== rider.active
            ? active
              ? ta("admin.delivery.riders.activateBody")
              : ta("admin.delivery.riders.deactivateBody")
            : ta("admin.delivery.riders.zonesBody")
        }
        confirmLabel={ta("admin.delivery.riders.saveChanges")}
        destructive={rider.active && !active}
        reason="required"
        done={ta("admin.delivery.riders.saved")}
        onConfirm={async (reason) => {
          await clientApi.admin.delivery.updateRider({
            id: rider.id,
            reason: reason ?? "",
            ...(active !== rider.active ? { active } : {}),
            ...(zonesChanged ? { zoneIds: [...picked] } : {}),
          });
          onClose();
          router.refresh();
        }}
      />
      <ConfirmDialog
        open={confirm === "off"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={ta("admin.delivery.riders.offTitle", { name: rider.name })}
        body={ta("admin.delivery.riders.offBody")}
        confirmLabel={ta("admin.delivery.riders.setOffDuty")}
        reason="required"
        done={ta("admin.delivery.riders.offDone")}
        onConfirm={async (reason) => {
          await clientApi.admin.delivery.setRiderDuty({
            id: rider.id,
            onDuty: false,
            reason: reason ?? "",
          });
          onClose();
        }}
      />
    </div>
  );
}

/** Riders (phase2plan.md 4.11): status, zones, today's work, cash and 30-day performance; tap a row for details. */
export function RiderList({ riders, zones }: { riders: AdminDeliveryRider[]; zones: Zone[] }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<AdminDeliveryRider | null>(null);
  const show = (r: AdminDeliveryRider) => {
    setOpen(r);
    ref.current?.showModal();
  };
  const close = () => ref.current?.close();

  if (!riders.length)
    return (
      <Empty
        icon={<Motorcycle size={36} aria-hidden />}
        title={ta("admin.riders.empty")}
        body={ta("admin.delivery.riders.emptyBody")}
      />
    );
  return (
    <>
      <ul className="divide-y divide-line">
        {riders.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => show(r)}
              className="hover:bg-row-hover grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-left md:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_9rem_7rem_8rem]"
              aria-haspopup="dialog"
            >
              <Monogram name={r.name} />
              <span className="min-w-0">
                <span className="block truncate text-body-sm font-medium">{r.name}</span>
                <span className="num block truncate text-caption text-ink-3">
                  {r.phoneMasked ?? "—"}
                  {r.lastSeenAt
                    ? ` · ${ta("admin.riders.changed", { ago: ago(r.lastSeenAt) })}`
                    : ""}
                </span>
              </span>
              <span className="flex flex-wrap justify-end gap-1.5 md:justify-start">
                {!r.active ? (
                  <Chip tone="neutral">{ta("admin.delivery.riders.inactive")}</Chip>
                ) : (
                  <Chip tone={r.onDuty ? "success" : "neutral"}>
                    {r.onDuty ? ta("admin.riders.onDuty") : ta("admin.riders.offDuty")}
                  </Chip>
                )}
                <span className="hidden truncate text-caption text-ink-3 md:inline">
                  {r.zones.length
                    ? r.zones.map((z) => z.name).join(", ")
                    : ta("admin.delivery.riders.allZones")}
                </span>
              </span>
              <span className="col-span-3 flex flex-wrap gap-x-4 gap-y-1 pl-11 text-caption text-ink-3 md:contents">
                <span className="num whitespace-nowrap md:text-right">
                  <span className="md:hidden">{ta("admin.delivery.riders.todayShort")} </span>
                  <span className="text-body-sm text-ink">
                    {ta("admin.delivery.riders.jobsCell", {
                      active: r.activeJobs,
                      done: r.deliveredToday,
                    })}
                  </span>
                </span>
                <span className="num md:text-right">
                  <span className="md:hidden">{ta("admin.riders.col.cashInHand")} </span>
                  <span
                    className={cn(
                      "text-body-sm",
                      r.cashInHandPaise ? "font-medium text-ink" : "text-ink-3",
                    )}
                  >
                    {money(r.cashInHandPaise)}
                  </span>
                </span>
                <span className="num md:text-right">
                  <span className="md:hidden">{ta("admin.delivery.riders.onTime30")} </span>
                  <span className="text-body-sm text-ink">
                    {r.onTimePercent30d === null ? "—" : `${r.onTimePercent30d}%`}
                  </span>
                  <span className="hidden text-caption text-ink-3 md:block">
                    {ta("admin.delivery.riders.delivered30Short", { count: r.delivered30d })}
                  </span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <dialog
        ref={ref}
        aria-labelledby="rider-panel-title"
        data-sheet="bottom"
        onClose={() => setOpen(null)}
        className="max-w-xl m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        {open ? <RiderPanel key={open.id} rider={open} zones={zones} onClose={close} /> : null}
      </dialog>
    </>
  );
}
