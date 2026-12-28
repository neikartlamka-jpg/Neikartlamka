"use client";

/**
 * Working a DPDP data request (phase2plan.md 4.6): start, make the personal-data file and download it, correct
 * details, erase an account (typed confirmation), complete or turn down. Every step is audited by the API.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { DownloadSimple, FileArrowDown, Play, Trash, X } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { withBase } from "@/lib/base-path";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ActionButton } from "./action-dialog";
import { ConfirmDialog } from "./confirm-dialog";
import { FieldHint } from "./field-hint";
import { toast } from "./toast";

const api = () => clientApi.admin.dataRequests;

export function StartButton({ id }: { id: string }) {
  return (
    <ActionButton
      label={ta("admin.dr.start")}
      title={ta("admin.dr.start")}
      confirmLabel={ta("admin.dr.start")}
      variant="primary"
      icon={<Play size={16} aria-hidden />}
      skipConfirm
      done={ta("admin.dr.started")}
      run={() => api().update({ id, action: "start" })}
    />
  );
}

export function RejectButton({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.dr.reject"), icon: <X size={16} aria-hidden /> }}
      title={ta("admin.dr.rejectTitle")}
      body={ta("admin.dr.rejectBody")}
      confirmLabel={ta("admin.dr.reject")}
      destructive
      reason="required"
      reasonLabel={ta("admin.dr.rejectReason")}
      reasonHint={ta("admin.dr.rejectHint")}
      done={ta("admin.dr.rejected")}
      onConfirm={(reason) => api().update({ id, action: "reject", note: reason })}
    />
  );
}

export function ReopenButton({ id }: { id: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.dr.reopen") }}
      title={ta("admin.dr.reopenTitle")}
      confirmLabel={ta("admin.dr.reopen")}
      reason="required"
      done={ta("admin.dr.reopened")}
      onConfirm={(reason) => api().update({ id, action: "reopen", note: reason })}
    />
  );
}

/** Makes the file (Excel by default), then offers the download once the worker has built it. */
export function ExportPanel({
  id,
  exportId,
  exportStatus,
  open,
}: {
  id: string;
  exportId: string | null;
  exportStatus: string | null;
  open: boolean;
}) {
  const router = useRouter();
  const fid = useId();
  const [format, setFormat] = useState<"xlsx" | "pdf" | "csv">("xlsx");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const building = exportStatus === "queued" || exportStatus === "running";

  // While the worker builds it, look again every few seconds.
  useEffect(() => {
    if (!building) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [building, router]);

  async function make() {
    setBusy(true);
    setError(null);
    try {
      await api().makeExport({ id, format });
      toast(ta("admin.dr.export.started"));
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (!exportId) return;
    try {
      const { url } = await clientApi.admin.exports.download({ id: exportId });
      window.location.assign(withBase(`/exports/file?u=${encodeURIComponent(url)}`));
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-1 text-body-sm text-ink-2">
        <li>{ta("admin.dr.export.step1")}</li>
        <li>{ta("admin.dr.export.step2")}</li>
        <li>{ta("admin.dr.export.step3")}</li>
      </ol>
      {exportStatus === "ready" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={download}>
            <DownloadSimple size={18} aria-hidden />
            {ta("admin.dr.export.download")}
          </Button>
          <p className="text-caption text-ink-3">{ta("admin.dr.export.linkHint")}</p>
        </div>
      ) : building ? (
        <p role="status" className="text-body-sm text-ink-2">
          {ta("admin.dr.export.building")}
        </p>
      ) : exportStatus === "failed" || exportStatus === "expired" ? (
        <FieldHint tone="error">{ta("admin.dr.export.failed")}</FieldHint>
      ) : null}
      {open && !building ? (
        <div className="flex flex-wrap items-end gap-2">
          <label htmlFor={`${fid}-f`} className="text-body-sm font-medium">
            {ta("admin.dr.export.format")}
            <select
              id={`${fid}-f`}
              value={format}
              onChange={(e) => setFormat(e.target.value as typeof format)}
              className="mt-1.5 block h-11 w-44 rounded-sm border border-control bg-surface px-3 text-body hover:border-ink"
            >
              <option value="xlsx">{ta("admin.dr.export.xlsx")}</option>
              <option value="pdf">PDF</option>
              <option value="csv">CSV</option>
            </select>
          </label>
          <Button variant={exportStatus === "ready" ? "secondary" : "primary"} onClick={make} disabled={busy} aria-busy={busy || undefined}>
            <FileArrowDown size={18} aria-hidden />
            {exportStatus ? ta("admin.dr.export.again") : ta("admin.dr.export.make")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CompleteButton({ id, primary }: { id: string; primary?: boolean }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.dr.complete"), variant: primary ? "primary" : "secondary" }}
      title={ta("admin.dr.completeTitle")}
      body={ta("admin.dr.completeBody")}
      confirmLabel={ta("admin.dr.complete")}
      reason="required"
      reasonLabel={ta("admin.dr.completeReason")}
      reasonHint={ta("admin.dr.completeHint")}
      done={ta("admin.dr.completed")}
      onConfirm={(reason) => api().complete({ id, note: reason ?? "" })}
    />
  );
}

export function CorrectionForm({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const fid = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = "mt-1.5 block h-11 w-full rounded-sm border border-control bg-surface px-3 text-body hover:border-ink";
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const newName = String(f.get("name") ?? "").trim();
        const email = String(f.get("email") ?? "").trim();
        const note = String(f.get("note") ?? "").trim();
        if (!newName && !email) return setError(ta("admin.dr.correct.nothing"));
        if (note.length < 3) return setError(ta("admin.common.reasonTooShort"));
        setBusy(true);
        setError(null);
        try {
          await api().correct({ id, name: newName || undefined, email: email || undefined, note });
          toast(ta("admin.dr.correct.done"));
          router.refresh();
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label htmlFor={`${fid}-n`} className="text-body-sm font-medium">
          {ta("admin.dr.correct.name")}
          <input id={`${fid}-n`} name="name" maxLength={80} placeholder={name} autoComplete="off" className={field} />
        </label>
        <label htmlFor={`${fid}-e`} className="text-body-sm font-medium">
          {ta("admin.dr.correct.email")}
          <input id={`${fid}-e`} name="email" type="email" maxLength={254} autoComplete="off" className={field} />
        </label>
      </div>
      <FieldHint>{ta("admin.dr.correct.hint")}</FieldHint>
      <label htmlFor={`${fid}-r`} className="text-body-sm font-medium">
        {ta("admin.dr.correct.note")}
        <textarea id={`${fid}-r`} name="note" rows={2} maxLength={500} required className={`${field} h-auto py-2`} />
      </label>
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
          {ta("admin.dr.correct.save")}
        </Button>
      </div>
    </form>
  );
}

export function EraseButton({ id, name, word }: { id: string; name: string; word: string }) {
  return (
    <ConfirmDialog
      trigger={{ label: ta("admin.dr.erase.button"), variant: "danger", icon: <Trash size={18} aria-hidden /> }}
      title={ta("admin.dr.erase.title", { name })}
      body={ta("admin.dr.erase.body")}
      confirmLabel={ta("admin.dr.erase.button")}
      destructive
      irreversible
      typed={word}
      reason="required"
      reasonLabel={ta("admin.dr.erase.reason")}
      reasonHint={ta("admin.dr.erase.reasonHint")}
      done={ta("admin.dr.erase.done")}
      onConfirm={(reason) => api().erase({ id, confirm: word, note: reason ?? "" })}
    />
  );
}
