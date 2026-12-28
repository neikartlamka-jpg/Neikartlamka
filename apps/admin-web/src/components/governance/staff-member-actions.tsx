"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { AdminStaffRole, StaffRoleMatrixRow } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "../confirm-dialog";
import { toast } from "../toast";
import { RolePicker } from "./staff-invite";

/** Change someone's staff roles, with a reason. Locked for the owner and for yourself. */
export function StaffRolesForm({
  id,
  roles: initial,
  matrix,
  locked,
}: {
  id: string;
  roles: AdminStaffRole[];
  matrix: StaffRoleMatrixRow[];
  locked: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const [roles, setRoles] = useState(initial);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const changed = [...roles].sort().join() !== [...initial].sort().join();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!changed) return setError(ta("admin.staff.rolesUnchanged"));
    if (!roles.length) return setError(ta("admin.staff.needRole"));
    if (reason.trim().length < 3) return setError(ta("admin.common.reasonTooShort"));
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.staff.setRoles({ id, roles, reason: reason.trim() });
      toast(ta("admin.staff.rolesSaved"));
      setReason("");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <fieldset disabled={locked}>
        <legend className="sr-only">{ta("admin.staff.rolesTitle")}</legend>
        <RolePicker value={roles} onChange={setRoles} matrix={matrix} disabled={locked} />
      </fieldset>
      {!locked && changed ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${uid}-r`} className="text-body-sm font-medium">
            {ta("admin.staff.rolesReason")}
          </label>
          <textarea
            id={`${uid}-r`}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-sm border border-control bg-surface px-3 py-2 text-body hover:border-ink"
          />
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-sm bg-danger-subtle px-3 py-2.5 text-body-sm text-danger"
        >
          {error}
        </p>
      ) : null}
      {!locked ? (
        <div>
          <Button
            type="submit"
            variant={changed ? "primary" : "secondary"}
            loading={busy}
            disabled={!changed}
          >
            {ta("admin.staff.rolesSave")}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

export function SignOutSession({
  id,
  sessionId,
  device,
}: {
  id: string;
  sessionId: string;
  device: string;
}) {
  return (
    <ConfirmDialog
      trigger={{
        label: (
          <>
            {ta("admin.staff.signOut")}
            <span className="sr-only"> {device}</span>
          </>
        ),
        variant: "secondary",
      }}
      title={ta("admin.staff.signOutTitle")}
      body={ta("admin.staff.signOutBody", { device })}
      confirmLabel={ta("admin.staff.signOut")}
      done={ta("admin.staff.signedOut")}
      onConfirm={() => clientApi.admin.staff.revokeSession({ id, sessionId })}
    />
  );
}

export function SignOutEverywhere({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.staff.signOutAll"), variant: "secondary" }}
      title={ta("admin.staff.signOutAllTitle", { name })}
      body={ta("admin.staff.signOutAllBody")}
      confirmLabel={ta("admin.staff.signOutAll")}
      reason="required"
      done={ta("admin.staff.signedOutAll")}
      onConfirm={(reason) => clientApi.admin.staff.revokeAllSessions({ id, reason: reason ?? "" })}
    />
  );
}

export function ResetMfa({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.staff.resetMfa"), variant: "secondary" }}
      title={ta("admin.staff.resetMfaTitle", { name })}
      body={ta("admin.staff.resetMfaBody")}
      confirmLabel={ta("admin.staff.resetMfa")}
      destructive
      reason="required"
      done={ta("admin.staff.resetMfaDone")}
      onConfirm={(reason) => clientApi.admin.staff.resetMfa({ id, reason: reason ?? "" })}
    />
  );
}

export function Deactivate({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.staff.deactivate"), variant: "danger" }}
      title={ta("admin.staff.deactivateTitle", { name })}
      body={ta("admin.staff.deactivateBody")}
      confirmLabel={ta("admin.staff.deactivate")}
      destructive
      typed={name}
      reason="required"
      done={ta("admin.staff.deactivateDone")}
      onConfirm={(reason) =>
        clientApi.admin.staff.deactivate({ id, reason: reason ?? "", confirmName: name })
      }
    />
  );
}

export function Reactivate({ id, name }: { id: string; name: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.staff.reactivate"), variant: "primary" }}
      title={ta("admin.staff.reactivateTitle", { name })}
      body={ta("admin.staff.reactivateBody")}
      confirmLabel={ta("admin.staff.reactivate")}
      reason="required"
      done={ta("admin.staff.reactivateDone")}
      onConfirm={(reason) => clientApi.admin.staff.reactivate({ id, reason: reason ?? "" })}
    />
  );
}
