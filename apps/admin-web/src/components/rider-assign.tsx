"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Motorcycle } from "@phosphor-icons/react";
import { Button, buttonClass } from "@toumun/ui-web";
import type { AdminRiderOption } from "@toumun/contracts";
import { clientApi, errorMessage } from "@/lib/client-api";
import { rich } from "@/lib/rich";
import { toast } from "./toast";

/**
 * Give a delivery to a rider, or move it to another one (phase1plan.md 8.3). Riders on duty are listed first.
 * Both riders are told; the move is written to the audit trail with the reason.
 */
export function RiderAssign({
  sellerOrderId,
  subOrderNo,
  currentRiderId,
}: {
  sellerOrderId: string;
  subOrderNo: string;
  currentRiderId: string | null;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [riders, setRiders] = useState<AdminRiderOption[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setError(null);
    ref.current?.showModal();
    if (!riders) {
      try {
        setRiders(await clientApi.admin.riderOptions({}));
      } catch (e) {
        setError(errorMessage(e, ta("admin.riders.assign.loadFailed")));
      }
    }
  }

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const riderUserId = String(data.get("rider") ?? "");
    const reason = String(data.get("reason") ?? "").trim();
    if (!riderUserId) return setError(ta("admin.riders.assign.chooseError"));
    if (reason.length < 3) return setError(ta("admin.common.reasonTooShort"));
    setBusy(true);
    setError(null);
    try {
      const out = await clientApi.admin.assignRider({ sellerOrderId, riderUserId, reason });
      ref.current?.close();
      toast(ta("admin.riders.assign.done", { subOrderNo, rider: out.riderName }));
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const choices = (riders ?? []).filter((r) => r.id !== currentRiderId);
  return (
    <>
      <button
        type="button"
        className={buttonClass({ variant: "secondary", size: "sm" })}
        onClick={open}
      >
        <Motorcycle size={16} aria-hidden />
        {currentRiderId
          ? ta("admin.riders.assign.reassignButton")
          : ta("admin.riders.assign.assignButton")}
      </button>
      <dialog
        ref={ref}
        aria-labelledby={`${id}-t`}
        className="max-w-md m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2"
      >
        <form
          method="dialog"
          className="flex flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          <div className="flex flex-col gap-4 px-5 pt-5">
            <div>
              <h2 id={`${id}-t`} className="text-h3 font-semibold">
                {rich(
                  currentRiderId
                    ? ta("admin.riders.assign.reassignTitle")
                    : ta("admin.riders.assign.assignTitle"),
                  { subOrderNo: <span className="num">{subOrderNo}</span> },
                )}
              </h2>
              <p className="mt-1.5 text-body-sm text-ink-2">
                {currentRiderId
                  ? ta("admin.riders.assign.reassignBody")
                  : ta("admin.riders.assign.assignBody")}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-r`} className="text-body-sm font-medium">
                {ta("admin.riders.assign.rider")}
              </label>
              <select
                id={`${id}-r`}
                name="rider"
                required
                disabled={!riders}
                className="h-10 w-full rounded-sm border border-control bg-surface px-3 text-body-sm hover:border-ink"
                defaultValue=""
              >
                <option value="" disabled>
                  {riders
                    ? choices.length
                      ? ta("admin.riders.assign.choose")
                      : ta("admin.riders.assign.noOthers")
                    : ta("admin.riders.assign.loading")}
                </option>
                {choices.map((r) => (
                  <option key={r.id} value={r.id}>
                    {ta(
                      r.onDuty ? "admin.riders.assign.optionOn" : "admin.riders.assign.optionOff",
                      {
                        name: r.name,
                        jobs: r.activeJobs,
                      },
                    )}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-n`} className="text-body-sm font-medium">
                {ta("admin.common.reason")}
              </label>
              <textarea
                id={`${id}-n`}
                name="reason"
                rows={3}
                maxLength={500}
                placeholder={ta("admin.riders.assign.reasonPlaceholder")}
                className="w-full rounded-sm border border-control bg-surface px-3 py-2 text-body-sm placeholder:text-ink-3 hover:border-ink"
              />
            </div>
            {error ? (
              <p
                role="alert"
                className="rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
              >
                {error}
              </p>
            ) : null}
          </div>
          <div className="bg-head mt-5 flex justify-end gap-2 border-t border-line px-5 py-3">
            <Button type="button" variant="ghost" onClick={() => ref.current?.close()}>
              {ta("admin.common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !choices.length} aria-busy={busy || undefined}>
              {currentRiderId
                ? ta("admin.riders.assign.reassign")
                : ta("admin.riders.assign.assign")}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
