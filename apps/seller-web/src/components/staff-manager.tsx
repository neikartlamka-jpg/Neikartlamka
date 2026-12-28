"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { StaffInvite, StaffMember, StaffRole } from "@toumun/contracts";
import { ROLE_HINT, ROLE_LABEL, STAFF_ROLES } from "@toumun/contracts/constants";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { phone as formatPhone } from "@/lib/format";
import { ts } from "@toumun/i18n/seller";
import { StepUpPrompt } from "./account-security";

type InviteInput = { phone: string; role: StaffRole } | { email: string; role: StaffRole };

const needsStepUp = (e: unknown) =>
  Boolean(e && typeof e === "object" && "data" in e && (e.data as { stepUpRequired?: unknown } | undefined)?.stepUpRequired);

/**
 * Invite by phone number or email, with a role. Adding someone is confirmed with a code sent to the owner (step-up,
 * phase3plan.md section 3); one confirmation covers further invites for 5 minutes, so the code is asked for only
 * when the API wants it.
 */
export function InviteStaff() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [by, setBy] = useState<"phone" | "email">("phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, setPending] = useState<InviteInput | null>(null);

  const invited = (input: InviteInput) => {
    formRef.current?.reset();
    setPending(null);
    setDone(
      ts("seller.staff.invitedWeb", {
        role: ROLE_LABEL[input.role],
        contact: "phone" in input ? ts("seller.staff.thisNumber") : ts("seller.staff.thisEmail"),
      }),
    );
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-4">
      <form
        ref={formRef}
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const contact = String(f.get("contact") ?? "").trim();
          const role = String(f.get("role")) as StaffRole;
          if (!contact)
            return setError(
              by === "phone" ? ts("seller.staff.enterMobile") : ts("seller.staff.enterEmail"),
            );
          const input: InviteInput = by === "phone" ? { phone: contact, role } : { email: contact, role };
          setBusy(true);
          setError(null);
          setDone(null);
          try {
            await clientApi.staff.invite(input);
            invited(input);
          } catch (err) {
            if (needsStepUp(err)) setPending(input);
            else setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset className="flex gap-4 text-body-sm" disabled={Boolean(pending)}>
          <legend className="sr-only">{ts("seller.staff.inviteBy")}</legend>
          {(["phone", "email"] as const).map((k) => (
            <label key={k} className="inline-flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="by"
                value={k}
                checked={by === k}
                onChange={() => setBy(k)}
                className="size-4 accent-navy"
              />
              {k === "phone" ? ts("seller.staff.mobileNumber") : ts("seller.staff.email")}
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="contact"
            label={by === "phone" ? ts("seller.staff.theirMobile") : ts("seller.staff.theirEmail")}
          >
            <input
              key={by}
              id="contact"
              name="contact"
              type={by === "phone" ? "tel" : "email"}
              inputMode={by === "phone" ? "numeric" : "email"}
              autoComplete="off"
              readOnly={Boolean(pending)}
              placeholder={by === "phone" ? "98765 43210" : "name@example.com"}
              className={`${inputClass} ${by === "phone" ? "tabular-nums" : ""}`}
            />
          </Field>
          <Field id="role" label={ts("seller.staff.role")}>
            <select id="role" name="role" defaultValue="packer" disabled={Boolean(pending)} className={inputClass}>
              {STAFF_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ts("seller.staff.roleOption", { role: ROLE_LABEL[r], hint: ROLE_HINT[r] })}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {error ? (
          <p role="alert" className="text-body-sm text-danger">
            {error}
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-body-sm text-success">
            {done}
          </p>
        ) : null}
        {pending ? null : (
          <div>
            <Button type="submit" loading={busy}>
              {ts("seller.staff.sendInvite")}
            </Button>
          </div>
        )}
      </form>
      {pending ? (
        <StepUpPrompt
          purpose="staff"
          action={ts("seller.account.stepUp.actionInviteStaff")}
          onConfirm={async (stepUpCode) => {
            await clientApi.staff.invite({ ...pending, stepUpCode });
            invited(pending);
          }}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </div>
  );
}

/** One person on the staff: change their role or remove them. The owner's row is read-only. */
export function StaffRow({ member }: { member: StaffMember }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  const fixed = member.role === "owner" || member.isYou;
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="truncate text-body-sm font-medium text-ink">
          {member.name}
          {member.isYou ? <span className="font-normal text-ink-3"> {ts("seller.staff.you")}</span> : null}
        </p>
        <p className="truncate text-caption text-ink-3 tabular-nums">
          {[member.phone ? formatPhone(member.phone) : null, member.email]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {error ? (
          <p role="alert" className="mt-1 text-caption text-danger">
            {error}
          </p>
        ) : null}
      </div>
      {fixed ? (
        <span className="text-body-sm text-ink-2">{ROLE_LABEL[member.role]}</span>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={`role-${member.userId}`} className="sr-only">
            {ts("seller.staff.roleFor", { name: member.name })}
          </label>
          <select
            id={`role-${member.userId}`}
            value={member.role}
            disabled={busy}
            onChange={(e) =>
              run(() =>
                clientApi.staff.setRole({
                  userId: member.userId,
                  role: e.target.value as StaffRole,
                }),
              )
            }
            className={`${inputClass} h-9 w-auto text-body-sm`}
          >
            {STAFF_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          {confirm ? (
            <>
              <Button
                size="sm"
                variant="danger"
                loading={busy}
                onClick={() => run(() => clientApi.staff.remove({ userId: member.userId }))}
              >
                {ts("seller.staff.removeNow")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>
                {ts("seller.staff.keep")}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)} disabled={busy}>
              {ts("seller.common.remove")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** An invite nobody has used yet. */
export function InviteRow({ invite }: { invite: StaffInvite }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-body-sm text-ink tabular-nums">
          {invite.phone ? formatPhone(invite.phone) : invite.email}
        </p>
        <p className="text-caption text-ink-3">{ROLE_LABEL[invite.role]}</p>
        {error ? (
          <p role="alert" className="mt-1 text-caption text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <Button
        size="sm"
        variant="ghost"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await clientApi.staff.cancelInvite({ id: invite.id });
            router.refresh();
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {ts("seller.staff.cancelInvite")}
      </Button>
    </li>
  );
}
