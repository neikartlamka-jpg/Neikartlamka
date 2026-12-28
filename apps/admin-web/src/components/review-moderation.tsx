"use client";

/**
 * Review moderation extras (phase2plan.md 4.12): the word list that flags reviews, and hiding any review with a
 * reason (shown again with "Show"). The API audits every change.
 */
import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { EyeSlash, Eye, Plus, Trash } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import type { ReviewKeyword } from "@toumun/contracts";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";
import { FieldHint } from "./field-hint";
import { toast } from "./toast";

const api = () => clientApi.admin.reviewModeration;

export function HideReviewButton({ reviewId, product, hidden }: { reviewId: string; product: string; hidden: boolean }) {
  return hidden ? (
    <ConfirmDialog
      trigger={{ label: ta("admin.rmod.show"), icon: <Eye size={18} aria-hidden /> }}
      title={ta("admin.rmod.showTitle")}
      body={ta("admin.rmod.showBody", { product })}
      confirmLabel={ta("admin.rmod.show")}
      reason="required"
      done={ta("admin.rmod.shown")}
      onConfirm={(reason) => api().setHidden({ reviewId, hidden: false, reason: reason ?? "" })}
    />
  ) : (
    <ConfirmDialog
      trigger={{ label: ta("admin.rmod.hide"), variant: "secondary", icon: <EyeSlash size={18} aria-hidden /> }}
      title={ta("admin.rmod.hideTitle")}
      body={ta("admin.rmod.hideBody", { product })}
      confirmLabel={ta("admin.rmod.hide")}
      destructive
      reason="required"
      reasonHint={ta("admin.rmod.hideHint")}
      done={ta("admin.rmod.hidden")}
      onConfirm={(reason) => api().setHidden({ reviewId, hidden: true, reason: reason ?? "" })}
      undo={() => api().setHidden({ reviewId, hidden: false, reason: ta("admin.cust.undoReason") })}
    />
  );
}

export function KeywordManager({ words }: { words: ReviewKeyword[] }) {
  const router = useRouter();
  const id = useId();
  const [word, setWord] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = "mt-1.5 block h-11 w-full rounded-sm border border-control bg-surface px-3 text-body hover:border-ink";
  return (
    <div className="flex flex-col gap-5">
      <form
        className="grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          if (word.trim().length < 2) return setError(ta("admin.rmod.wordShort"));
          setBusy(true);
          setError(null);
          try {
            const k = await api().addKeyword({ keyword: word.trim(), reason: reason.trim() || undefined });
            setWord("");
            setReason("");
            toast(ta("admin.rmod.added", { word: k.keyword, count: k.matches }));
            router.refresh();
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <label htmlFor={`${id}-w`} className="text-body-sm font-medium">
          {ta("admin.rmod.word")}
          <input id={`${id}-w`} value={word} onChange={(e) => setWord(e.target.value)} maxLength={40} autoComplete="off" className={field} aria-describedby={`${id}-h`} />
        </label>
        <label htmlFor={`${id}-r`} className="text-body-sm font-medium">
          {ta("admin.rmod.why")} <span className="font-normal text-ink-3">{ta("admin.common.optional")}</span>
          <input id={`${id}-r`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={field} />
        </label>
        <Button type="submit" disabled={busy} aria-busy={busy || undefined}>
          <Plus size={18} aria-hidden />
          {ta("admin.rmod.add")}
        </Button>
      </form>
      <FieldHint id={`${id}-h`}>{ta("admin.rmod.wordHint")}</FieldHint>
      {error ? <FieldHint tone="error">{error}</FieldHint> : null}
      {words.length ? (
        <ul className="divide-y divide-line rounded-md border border-line">
          {words.map((k) => (
            <li key={k.id} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="font-mono block text-body-sm font-medium break-all text-ink">{k.keyword}</span>
                <span className="block text-caption text-ink-3">{k.reason ?? ta("admin.rmod.noReason")}</span>
              </span>
              <span className="num text-caption text-ink-2">{ta("admin.rmod.matches", { count: k.matches })}</span>
              <ConfirmDialog
                trigger={{ label: ta("admin.rmod.remove"), size: "sm", variant: "ghost", icon: <Trash size={16} aria-hidden /> }}
                title={ta("admin.rmod.removeTitle", { word: k.keyword })}
                body={ta("admin.rmod.removeBody")}
                confirmLabel={ta("admin.rmod.remove")}
                done={ta("admin.rmod.removed")}
                onConfirm={() => api().removeKeyword({ id: k.id })}
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body-sm text-ink-3">{ta("admin.rmod.noWords")}</p>
      )}
    </div>
  );
}
