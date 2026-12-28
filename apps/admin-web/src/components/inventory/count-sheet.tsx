"use client";

import { ta } from "@toumun/i18n/admin";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowCounterClockwise, CheckCircle, MagnifyingGlass, X } from "@phosphor-icons/react";
import type { CountDetail } from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Thumb } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { signed } from "@/lib/inventory";

type SaveState = "idle" | "saving" | "saved" | "failed";

/**
 * The count sheet while counting: one big number box per item, Enter moves to the next, numbers save by themselves
 * a moment after typing (and on "Save counts"). "Review differences" saves, then shows only what differs.
 */
export function CountSheet({ count }: { count: CountDetail }) {
  const router = useRouter();
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      count.lines.map((l) => [l.variantId, l.countedQty === null ? "" : String(l.countedQty)]),
    ),
  );
  const dirty = useRef(new Set<string>());
  // The latest numbers for the saver (it runs later, from a timer).
  const valuesRef = useRef(values);
  const [state, setState] = useState<SaveState>("idle");
  const [q, setQ] = useState("");
  // The items left to count when "Not counted yet" was chosen, so a row doesn't vanish while typing in it.
  const [leftIds, setLeftIds] = useState<Set<string> | null>(null);
  const onlyLeft = leftIds !== null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef<Promise<boolean> | null>(null);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (saving.current) await saving.current;
    if (!dirty.current.size) return true;
    const ids = [...dirty.current];
    dirty.current.clear();
    setState("saving");
    const run = (async () => {
      try {
        await clientApi.admin.inventory.saveCount({
          id: count.id,
          lines: ids.map((v) => {
            const raw = valuesRef.current[v] ?? "";
            return { variantId: v, countedQty: raw === "" ? null : Number(raw) };
          }),
        });
        setState("saved");
        return true;
      } catch {
        for (const v of ids) dirty.current.add(v);
        setState("failed");
        return false;
      } finally {
        saving.current = null;
      }
    })();
    saving.current = run;
    return run;
  }, [count.id]);

  // Save before leaving the page (best effort) and stop the timer.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current.size) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function change(variantId: string, raw: string) {
    const v = raw.replace(/\D/g, "").slice(0, 6);
    valuesRef.current = { ...valuesRef.current, [variantId]: v };
    setValues(valuesRef.current);
    dirty.current.add(variantId);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 1200);
  }

  const counted = Object.values(values).filter((v) => v !== "").length;
  const term = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      count.lines.filter(
        (l) =>
          (!leftIds || leftIds.has(l.variantId)) &&
          (!term || `${l.title} ${l.variantLabel} ${l.sku}`.toLowerCase().includes(term)),
      ),
    [count.lines, leftIds, term],
  );

  function next(i: number) {
    const el = document.getElementById(`${id}-c-${i + 1}`) as HTMLInputElement | null;
    if (el) {
      el.focus();
      el.select();
    } else void flush();
  }

  async function review() {
    setBusy(true);
    setError(null);
    try {
      if (!(await flush())) throw new Error(ta("admin.inventory.counts.saveFailed"));
      await clientApi.admin.inventory.reviewCount({ id: count.id });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{ta("admin.inventory.counts.search")}</span>
          <MagnifyingGlass
            size={18}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
          />
          <input
            type="search"
            className={cn(inputClass, "pl-10")}
            placeholder={ta("admin.inventory.counts.search")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <div
          role="group"
          aria-label={ta("admin.inventory.counts.sheet")}
          className="flex rounded-sm border border-line p-0.5"
        >
          {[false, true].map((left) => (
            <button
              key={String(left)}
              type="button"
              aria-pressed={onlyLeft === left}
              onClick={() =>
                setLeftIds(
                  left ? new Set(Object.keys(values).filter((k) => values[k] === "")) : null,
                )
              }
              className={cn(
                "h-10 flex-1 rounded-[3px] px-3 text-body-sm font-medium whitespace-nowrap",
                onlyLeft === left ? "bg-navy text-on-fill" : "text-ink-2 hover:bg-sunken",
              )}
            >
              {left ? ta("admin.inventory.counts.showLeft") : ta("admin.inventory.counts.showAll")}
            </button>
          ))}
        </div>
      </div>

      <ul className="divide-y divide-line rounded-md border border-line bg-surface">
        {shown.map((l, i) => {
          const raw = values[l.variantId] ?? "";
          const diff = raw === "" ? null : Number(raw) - l.currentQty;
          const name = `${l.title}, ${l.variantLabel}`;
          return (
            <li
              key={l.variantId}
              className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-center gap-x-3 gap-y-2 px-3 py-3 sm:grid-cols-[minmax(0,1fr)_6rem_7rem_6rem] sm:px-4"
            >
              <div className="flex min-w-0 items-center gap-3">
                <Thumb imageKey={l.imageKey} />
                <div className="min-w-0">
                  <p className="line-clamp-2 text-body-sm font-medium text-ink">{l.title}</p>
                  <p className="truncate text-caption text-ink-3">
                    {l.variantLabel} · {l.sku}
                  </p>
                  <p className="text-caption text-ink-2 sm:hidden">
                    {ta("admin.inventory.counts.expected")}:{" "}
                    <span className="num font-semibold">{l.currentQty}</span>
                    {diff ? (
                      <span
                        className={cn(
                          "num ml-2 font-semibold",
                          diff < 0 ? "text-danger" : "text-success",
                        )}
                      >
                        {signed(diff)}
                      </span>
                    ) : null}
                  </p>
                </div>
              </div>
              <p className="hidden text-right sm:block">
                <span className="block text-caption text-ink-3">
                  {ta("admin.inventory.counts.expected")}
                </span>
                <span className="num text-body font-semibold">{l.currentQty}</span>
              </p>
              <input
                id={`${id}-c-${i}`}
                className={cn(
                  inputClass,
                  "num text-body-lg h-12 text-right font-semibold",
                  diff !== null && diff !== 0 && "border-warning",
                )}
                inputMode="numeric"
                pattern="[0-9]*"
                enterKeyHint="next"
                placeholder="–"
                value={raw}
                onChange={(e) => change(l.variantId, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    next(i);
                  }
                }}
                onBlur={() => {
                  if (dirty.current.size) void flush();
                }}
                aria-label={ta("admin.inventory.counts.countedFor", { name })}
                aria-describedby={`${id}-d-${i}`}
              />
              <p id={`${id}-d-${i}`} className="hidden text-right sm:block">
                <span className="block text-caption text-ink-3">
                  {ta("admin.inventory.counts.difference")}
                </span>
                <span
                  className={cn(
                    "num text-body font-semibold",
                    diff === null
                      ? "text-ink-3"
                      : diff < 0
                        ? "text-danger"
                        : diff > 0
                          ? "text-success"
                          : "text-ink-2",
                  )}
                >
                  {diff === null ? ta("admin.inventory.counts.notCounted") : signed(diff)}
                </span>
              </p>
            </li>
          );
        })}
      </ul>

      <div className="backdrop-blur sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t border-line bg-surface/95 px-4 py-3 max-sm:bottom-[4.0625rem] sm:flex-row sm:items-center md:mx-0 md:rounded-md md:border">
        <div className="min-w-0 flex-1">
          <p className="text-body-sm font-semibold text-ink">
            {ta("admin.inventory.counts.progressLine", { counted, items: count.lines.length })}
          </p>
          <p
            role="status"
            aria-live="polite"
            className={cn("text-caption", state === "failed" ? "text-danger" : "text-ink-3")}
          >
            {state === "saving"
              ? ta("admin.inventory.counts.saving")
              : state === "saved"
                ? ta("admin.inventory.counts.savedAt")
                : state === "failed"
                  ? ta("admin.inventory.counts.saveFailed")
                  : ""}
          </p>
          {error ? (
            <p role="alert" className="text-caption text-danger">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void flush()} className="flex-1 sm:flex-none">
            {ta("admin.inventory.counts.save")}
          </Button>
          <Button
            variant="primary"
            onClick={review}
            loading={busy}
            disabled={busy || counted === 0}
            className="flex-1 sm:flex-none"
          >
            {ta("admin.inventory.counts.review")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** In review: post the differences (with a reason), or go back to counting. */
export function CountReviewActions({
  id,
  changes,
  place,
}: {
  id: string;
  changes: number;
  place: string;
}) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.inventory.counts.post"),
        variant: "primary",
        icon: <CheckCircle size={18} aria-hidden />,
      }}
      title={ta("admin.inventory.counts.postTitle", { count: changes })}
      body={
        changes
          ? ta("admin.inventory.counts.postBody", { place })
          : ta("admin.inventory.counts.postNone")
      }
      confirmLabel={ta("admin.inventory.counts.post")}
      reason="required"
      reasonLabel={ta("admin.inventory.common.reasonLabel")}
      reasonHint={ta("admin.inventory.common.reasonHint")}
      done={ta("admin.inventory.counts.posted")}
      onConfirm={(reason) => clientApi.admin.inventory.postCount({ id, reason: reason ?? "" })}
    />
  );
}

export function ReopenCountButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      loading={busy}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await clientApi.admin.inventory.reopenCount({ id });
          router.refresh();
        } finally {
          setBusy(false);
        }
      }}
    >
      <ArrowCounterClockwise size={16} aria-hidden />
      {ta("admin.inventory.counts.backToCounting")}
    </Button>
  );
}

export function CancelCountButton({ id, no }: { id: string; no: string }) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.inventory.counts.cancel"),
        variant: "ghost",
        icon: <X size={16} aria-hidden />,
      }}
      title={ta("admin.inventory.counts.cancelTitle", { no })}
      body={ta("admin.inventory.counts.cancelBody")}
      confirmLabel={ta("admin.inventory.counts.cancel")}
      destructive
      reason="required"
      reasonLabel={ta("admin.inventory.common.reasonLabel")}
      reasonHint={ta("admin.inventory.common.cancelReasonHint")}
      done={ta("admin.inventory.counts.cancelled")}
      onConfirm={(reason) => clientApi.admin.inventory.cancelCount({ id, reason: reason ?? "" })}
    />
  );
}
