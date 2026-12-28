"use client";

/**
 * Prohibited keywords (phase2plan.md 4.3): add or edit a word, pause or resume it, delete it. Words flag products
 * for review when a seller adds or edits them.
 */
import { ta } from "@toumun/i18n/admin";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Pause, PencilSimple, Play, Plus, Trash } from "@phosphor-icons/react";
import type { ProhibitedRow } from "@toumun/contracts";
import { Button, cn, inputClass, type ButtonVariant } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";
import { FieldHint } from "./field-hint";
import { toast } from "./toast";
import { FormDialog, hintClass, labelClass, Toggle } from "./catalogue-ui";

type Scope = ProhibitedRow["scope"];

export function AddKeywordButton({
  scope = "all",
  variant = "primary",
  label = ta("admin.cat.kw.add"),
}: {
  scope?: Scope;
  variant?: ButtonVariant;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant={variant}
        size={variant === "primary" ? "md" : "sm"}
        className={variant === "primary" ? "" : "h-11 sm:h-9"}
        onClick={() => setOpen(true)}
      >
        <Plus size={16} aria-hidden />
        {label}
      </Button>
      {open ? <KeywordDialog row={null} scope={scope} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function KeywordDialog({
  row,
  scope,
  onClose,
}: {
  row: ProhibitedRow | null;
  scope: Scope;
  onClose: () => void;
}) {
  const router = useRouter();
  const [keyword, setKeyword] = useState(row?.keyword ?? "");
  const [s, setS] = useState<Scope>(row?.scope ?? scope);
  const [reason, setReason] = useState(row?.reason ?? "");
  const [active, setActive] = useState(row?.isActive ?? true);
  const [kwErr, setKwErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const k = keyword.trim().toLowerCase();
    if (k.length < 2 || k.length > 40) {
      setKwErr(ta("admin.cat.kw.err.keyword"));
      document.getElementById("kw-keyword")?.focus();
      return;
    }
    setKwErr(null);
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.catalog.saveProhibited({
        ...(row ? { id: row.id } : {}),
        keyword: k,
        scope: s,
        reason: reason.trim() || null,
        isActive: active,
      });
      toast(
        row ? ta("admin.cat.kw.saved", { keyword: k }) : ta("admin.cat.kw.added", { keyword: k }),
      );
      onClose();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={
        row ? ta("admin.cat.kw.editTitle", { keyword: row.keyword }) : ta("admin.cat.kw.newTitle")
      }
      description={ta("admin.cat.kw.dialogHint")}
      onSubmit={save}
      error={error}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {ta("admin.common.cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {row ? ta("admin.cat.kw.save") : ta("admin.cat.kw.create")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div>
          <label htmlFor="kw-keyword" className={labelClass}>
            {ta("admin.cat.kw.keyword")}
          </label>
          <input
            id="kw-keyword"
            value={keyword}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setKeyword(e.target.value)}
            aria-invalid={kwErr ? true : undefined}
            aria-describedby={kwErr ? "kw-keyword-err kw-keyword-hint" : "kw-keyword-hint"}
            className={cn(inputClass, "mt-1.5")}
          />
          {kwErr ? (
            <FieldHint id="kw-keyword-err" tone="error">
              {kwErr}
            </FieldHint>
          ) : null}
          <p id="kw-keyword-hint" className={hintClass}>
            {ta("admin.cat.kw.keywordHint")}
          </p>
        </div>
        <fieldset className="min-w-0">
          <legend className={labelClass}>{ta("admin.cat.kw.scope")}</legend>
          <div className="mt-2 flex flex-col gap-1.5">
            {(["all", "second_hand"] as const).map((k) => (
              <label
                key={k}
                className={cn(
                  "grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 rounded-sm border px-3 py-2.5",
                  s === k ? "border-navy bg-navy-subtle/50" : "border-line hover:border-control",
                )}
              >
                <input
                  type="radio"
                  name="kw-scope"
                  checked={s === k}
                  onChange={() => setS(k)}
                  className="row-span-2 mt-0.5 size-[1.125rem] shrink-0 accent-navy"
                />
                <span className="block text-body-sm font-medium text-ink">
                  {k === "all" ? ta("admin.cat.kw.all.title") : ta("admin.cat.kw.sh.title")}
                </span>
                <span className="block text-caption text-ink-3">
                  {k === "all" ? ta("admin.cat.kw.scopeAllHint") : ta("admin.cat.kw.scopeShHint")}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="kw-reason" className={labelClass}>
            {ta("admin.cat.kw.reason")}{" "}
            <span className="font-normal text-ink-3">{ta("admin.common.optional")}</span>
          </label>
          <textarea
            id="kw-reason"
            value={reason}
            maxLength={200}
            rows={2}
            onChange={(e) => setReason(e.target.value)}
            aria-describedby="kw-reason-hint"
            className="mt-1.5 w-full rounded-sm border border-control bg-surface px-3 py-2 text-body text-ink placeholder:text-ink-3 hover:border-ink"
          />
          <p id="kw-reason-hint" className={hintClass}>
            {ta("admin.cat.kw.reasonHint")}
          </p>
        </div>
        <Toggle
          label={ta("admin.cat.kw.active")}
          hint={ta("admin.cat.kw.activeHint")}
          checked={active}
          onChange={setActive}
        />
      </div>
    </FormDialog>
  );
}

export function KeywordActions({ row }: { row: ProhibitedRow }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);

  async function toggle() {
    setBusy(true);
    try {
      await clientApi.admin.catalog.saveProhibited({
        id: row.id,
        keyword: row.keyword,
        scope: row.scope,
        reason: row.reason,
        isActive: !row.isActive,
      });
      toast(
        row.isActive
          ? ta("admin.cat.kw.paused", { keyword: row.keyword })
          : ta("admin.cat.kw.resumed", { keyword: row.keyword }),
      );
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  }

  const btn = "h-11 sm:h-9";
  return (
    <div className="flex flex-wrap justify-end gap-1">
      <Button
        variant="ghost"
        size="sm"
        className={btn}
        onClick={() => setEditing(true)}
        aria-label={`${ta("admin.cat.kw.edit")}: ${row.keyword}`}
      >
        <PencilSimple size={16} aria-hidden />
        {ta("admin.cat.kw.edit")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className={btn}
        onClick={() => void toggle()}
        loading={busy}
        aria-label={`${row.isActive ? ta("admin.cat.kw.pause") : ta("admin.cat.kw.resume")}: ${row.keyword}`}
      >
        {busy ? null : row.isActive ? (
          <Pause size={16} aria-hidden />
        ) : (
          <Play size={16} aria-hidden />
        )}
        {row.isActive ? ta("admin.cat.kw.pause") : ta("admin.cat.kw.resume")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className={cn(btn, "text-danger hover:text-danger")}
        onClick={() => setRemoving(true)}
        aria-label={`${ta("admin.cat.kw.delete")}: ${row.keyword}`}
      >
        <Trash size={16} aria-hidden />
        {ta("admin.cat.kw.delete")}
      </Button>
      {editing ? (
        <KeywordDialog row={row} scope={row.scope} onClose={() => setEditing(false)} />
      ) : null}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={ta("admin.cat.kw.deleteTitle", { keyword: row.keyword })}
        body={
          row.matches
            ? ta("admin.cat.kw.deleteBodyMatches", { count: row.matches })
            : ta("admin.cat.kw.deleteBody")
        }
        confirmLabel={ta("admin.cat.kw.deleteConfirm")}
        destructive
        done={ta("admin.cat.kw.deleted", { keyword: row.keyword })}
        onConfirm={() => clientApi.admin.catalog.removeProhibited({ id: row.id })}
      />
    </div>
  );
}
