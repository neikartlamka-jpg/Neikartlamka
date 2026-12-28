"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { UserPlus } from "@phosphor-icons/react";
import type { AdminStaffRole, StaffRoleMatrixRow } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";
import { toast } from "../toast";
import { CopyLink } from "./copy-link";
import { ROLE_ORDER } from "./roles";

/** Role checkboxes with what each one may do. Shared by the invite dialog and the member's roles form. */
export function RolePicker({
  value,
  onChange,
  matrix,
  disabled,
  describedBy,
}: {
  value: AdminStaffRole[];
  onChange: (roles: AdminStaffRole[]) => void;
  matrix: StaffRoleMatrixRow[];
  disabled?: boolean;
  describedBy?: string;
}) {
  const label = (r: AdminStaffRole) => matrix.find((m) => m.role === r)?.label ?? r;
  return (
    <div className="grid gap-2 sm:grid-cols-2" aria-describedby={describedBy}>
      {ROLE_ORDER.map((r) => {
        const on = value.includes(r);
        return (
          <label
            key={r}
            className={cn(
              "grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 rounded-sm border px-3 py-2.5 transition-colors",
              on ? "border-navy bg-navy-subtle" : "border-line hover:border-control",
              disabled && "cursor-not-allowed opacity-70",
            )}
          >
            <input
              type="checkbox"
              data-role={r}
              checked={on}
              disabled={disabled}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))
              }
              className="row-span-2 mt-1 size-4 shrink-0 accent-[var(--color-navy)]"
            />
            <span className="text-body-sm font-medium text-ink">{label(r)}</span>
            <span className="col-start-2 text-caption text-ink-2">
              {ta(`admin.staff.roleHint.${r}`)}
            </span>
          </label>
        );
      })}
    </div>
  );
}

export function StaffInvite({ matrix }: { matrix: StaffRoleMatrixRow[] }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  useBackdropClose(ref);
  const id = useId();
  const [roles, setRoles] = useState<AdminStaffRole[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email: string; link: string | null } | null>(null);

  function open() {
    setRoles([]);
    setErrors({});
    setError(null);
    setSent(null);
    ref.current?.showModal();
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const name = String(f.get("name") ?? "").trim();
    const email = String(f.get("email") ?? "").trim();
    const phone = String(f.get("phone") ?? "").replace(/[\s-]/g, "");
    const errs: Record<string, string> = {};
    if (name.length < 2) errs.name = ta("admin.staff.needName");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = ta("admin.staff.needEmail");
    if (phone && !/^(\+91)?[6-9]\d{9}$/.test(phone)) errs.phone = ta("admin.staff.needPhone");
    if (!roles.length) errs.roles = ta("admin.staff.needRole");
    setErrors(errs);
    if (Object.keys(errs).length) {
      const first = Object.keys(errs)[0];
      ref.current
        ?.querySelector<HTMLElement>(first === "roles" ? "[data-role]" : `[name="${first}"]`)
        ?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await clientApi.admin.staff.invite({
        name,
        email,
        phone: phone || undefined,
        roles,
      });
      toast(ta("admin.staff.inviteSent", { email }));
      router.refresh();
      if (r.devLink) setSent({ email, link: r.devLink });
      else ref.current?.close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (k: string) =>
    errors[k] ? (
      <p id={`${id}-${k}-e`} className="text-caption font-medium text-danger">
        {errors[k]}
      </p>
    ) : null;

  return (
    <>
      <Button onClick={open}>
        <UserPlus size={18} aria-hidden />
        {ta("admin.staff.invite")}
      </Button>
      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        data-sheet="bottom"
        className="max-w-xl m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-hidden rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:max-h-[92dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
      >
        {sent ? (
          <div className="flex flex-col gap-4 p-5">
            <h2 id={`${id}-t`} className="text-h3 font-semibold">
              {ta("admin.staff.inviteSent", { email: sent.email })}
            </h2>
            {sent.link ? (
              <div className="rounded-sm border border-warning/30 bg-warning-subtle p-3">
                <p className="text-caption text-warning">{ta("admin.staff.devLink")}</p>
                <CopyLink link={sent.link} />
              </div>
            ) : null}
            <div className="flex justify-end">
              <Button onClick={() => ref.current?.close()}>{ta("admin.staff.done")}</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="flex max-h-[inherit] flex-col">
            <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-5 pb-2">
              <h2 id={`${id}-t`} className="text-h3 font-semibold">
                {ta("admin.staff.inviteTitle")}
              </h2>
              <p className="mt-1 text-body-sm text-ink-2">{ta("admin.staff.inviteLead")}</p>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
                  <label htmlFor={`${id}-name`} className="text-body-sm font-medium">
                    {ta("admin.staff.name")}
                  </label>
                  <input
                    id={`${id}-name`}
                    name="name"
                    autoComplete="off"
                    maxLength={80}
                    aria-invalid={errors.name ? true : undefined}
                    aria-describedby={errors.name ? `${id}-name-e` : undefined}
                    className={inputClass}
                  />
                  {fieldError("name")}
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor={`${id}-email`} className="text-body-sm font-medium">
                    {ta("admin.staff.email")}
                  </label>
                  <input
                    id={`${id}-email`}
                    name="email"
                    type="email"
                    autoComplete="off"
                    maxLength={120}
                    aria-invalid={errors.email ? true : undefined}
                    aria-describedby={errors.email ? `${id}-email-e` : undefined}
                    className={inputClass}
                  />
                  {fieldError("email")}
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <label htmlFor={`${id}-phone`} className="text-body-sm font-medium">
                    {ta("admin.staff.phone")}
                  </label>
                  <input
                    id={`${id}-phone`}
                    name="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    maxLength={14}
                    aria-invalid={errors.phone ? true : undefined}
                    aria-describedby={errors.phone ? `${id}-phone-e` : `${id}-phone-h`}
                    className={cn(inputClass, "num")}
                  />
                  {errors.phone ? (
                    fieldError("phone")
                  ) : (
                    <p id={`${id}-phone-h`} className="text-caption text-ink-3">
                      {ta("admin.staff.phoneHint")}
                    </p>
                  )}
                </div>
              </div>
              <fieldset
                className="mt-5"
                aria-describedby={errors.roles ? `${id}-roles-e` : `${id}-roles-h`}
              >
                <legend className="text-body-sm font-medium">{ta("admin.staff.pickRoles")}</legend>
                <p id={`${id}-roles-h`} className="mt-0.5 mb-2 text-caption text-ink-3">
                  {ta("admin.staff.pickRolesHint")}
                </p>
                <RolePicker value={roles} onChange={setRoles} matrix={matrix} />
                {fieldError("roles")}
              </fieldset>
              {error ? (
                <p
                  role="alert"
                  className="mt-4 rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
                >
                  {error}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
              <Button variant="ghost" onClick={() => ref.current?.close()}>
                {ta("admin.staff.cancel")}
              </Button>
              <Button type="submit" loading={busy}>
                {ta("admin.staff.sendInvite")}
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
