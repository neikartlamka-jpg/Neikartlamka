"use client";

/**
 * Buttons on a packing-queue card: the next step (accept → pack → ready) as the main button, and "Can't fulfil"
 * / "Cancel order" behind a dialog that asks why (common reasons first, then free text; the customer sees it).
 * Also keeps the queue fresh: refreshes every 30 seconds while the tab is visible.
 */
import { ta } from "@toumun/i18n/admin";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PackingOrder } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useBackdropClose } from "@/lib/dialog";

type Action = PackingOrder["actions"][number];
const FORWARD: Action[] = ["accept", "pack", "ready"];
const PRESETS = ["outOfStock", "damaged", "price", "customer", "other"] as const;
type Preset = (typeof PRESETS)[number];

const LABEL: Record<Action, string> = {
  accept: ta("admin.ownStore.packing.accept"),
  pack: ta("admin.ownStore.packing.pack"),
  ready: ta("admin.ownStore.packing.ready"),
  reject: ta("admin.ownStore.packing.reject"),
  cancel: ta("admin.ownStore.packing.cancel"),
};
const DONE: Record<Action, string> = {
  accept: ta("admin.ownStore.packing.done.accept"),
  pack: ta("admin.ownStore.packing.done.pack"),
  ready: ta("admin.ownStore.packing.done.ready"),
  reject: ta("admin.ownStore.packing.done.reject"),
  cancel: ta("admin.ownStore.packing.done.cancel"),
};
const PRESET_LABEL: Record<Preset, string> = {
  outOfStock: ta("admin.ownStore.packing.reason.outOfStock"),
  damaged: ta("admin.ownStore.packing.reason.damaged"),
  price: ta("admin.ownStore.packing.reason.price"),
  customer: ta("admin.ownStore.packing.reason.customer"),
  other: ta("admin.ownStore.packing.reason.other"),
};

function ReasonDialog({
  order,
  action,
  onClose,
}: {
  order: Pick<PackingOrder, "id" | "subOrderNo">;
  action: "reject" | "cancel" | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [preset, setPreset] = useState<Preset>("outOfStock");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useBackdropClose(ref);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (action && !d.open) d.showModal();
    if (!action && d.open) d.close();
  }, [action]);

  const reject = action === "reject";
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-b`}
      data-sheet="bottom"
      onClose={() => {
        setError(null);
        setText("");
        setPreset("outOfStock");
        onClose();
      }}
      className="max-w-md m-auto w-[calc(100%-2rem)] rounded-md border border-line bg-surface p-0 text-ink shadow-e2 max-sm:mb-0 max-sm:w-full max-sm:max-w-none max-sm:rounded-b-none"
    >
      <form
        className="flex flex-col"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!action) return;
          const reason =
            preset === "other"
              ? text.trim()
              : [PRESET_LABEL[preset], text.trim()].filter(Boolean).join(": ");
          if (reason.length < 3) return setError(ta("admin.common.reasonTooShort"));
          setBusy(true);
          setError(null);
          try {
            await clientApi.admin.ownStore.orderAction({
              id: order.id,
              action,
              reason: reason.slice(0, 500),
            });
            ref.current?.close();
            toast(DONE[action]);
            router.refresh();
          } catch (err) {
            setError(errorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="px-5 pt-5">
          <h2 id={`${id}-t`} className="text-h3 font-semibold break-words">
            {ta(
              reject ? "admin.ownStore.packing.rejectTitle" : "admin.ownStore.packing.cancelTitle",
              {
                no: order.subOrderNo,
              },
            )}
          </h2>
          <p id={`${id}-b`} className="mt-1.5 text-body-sm text-ink-2">
            {ta(reject ? "admin.ownStore.packing.rejectBody" : "admin.ownStore.packing.cancelBody")}
          </p>
          <fieldset className="mt-4" aria-describedby={`${id}-h`}>
            <legend className="text-body-sm font-medium">
              {ta("admin.ownStore.packing.reason")}
            </legend>
            <p id={`${id}-h`} className="mt-0.5 text-caption text-ink-3">
              {ta("admin.ownStore.packing.reasonHint")}
            </p>
            <div className="mt-2 flex flex-col gap-1">
              {PRESETS.map((p) => (
                <label
                  key={p}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 hover:bg-sunken has-checked:bg-navy-subtle"
                >
                  <input
                    type="radio"
                    name="preset"
                    value={p}
                    checked={preset === p}
                    onChange={() => setPreset(p)}
                    className="size-4 accent-navy"
                  />
                  <span className="text-body-sm">{PRESET_LABEL[p]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label htmlFor={`${id}-r`} className="mt-3 block text-body-sm font-medium">
            {ta("admin.ownStore.packing.reasonOther")}
            {preset !== "other" ? (
              <span className="font-normal text-ink-3"> {ta("admin.common.optional")}</span>
            ) : null}
          </label>
          <textarea
            id={`${id}-r`}
            rows={2}
            maxLength={400}
            value={text}
            onChange={(e) => setText(e.target.value)}
            required={preset === "other"}
            className="mt-1.5 w-full rounded-sm border border-control bg-surface px-3 py-2 text-body placeholder:text-ink-3 hover:border-ink"
          />
          {error ? (
            <p
              role="alert"
              className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
            >
              {error}
            </p>
          ) : null}
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => ref.current?.close()}>
            {ta("admin.ownStore.packing.keep")}
          </Button>
          <Button type="submit" variant="danger" loading={busy}>
            {ta(
              reject
                ? "admin.ownStore.packing.confirmReject"
                : "admin.ownStore.packing.confirmCancel",
            )}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

export function PackingActions({
  order,
}: {
  order: Pick<PackingOrder, "id" | "subOrderNo" | "actions">;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<Action | null>(null);
  const [asking, setAsking] = useState<"reject" | "cancel" | null>(null);
  const next = FORWARD.find((a) => order.actions.includes(a));
  const stops = (["reject", "cancel"] as const).filter((a) => order.actions.includes(a));

  async function run(action: Action) {
    setBusy(action);
    try {
      await clientApi.admin.ownStore.orderAction({ id: order.id, action });
      toast(DONE[action]);
      router.refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  }

  if (!next && !stops.length) return null;
  return (
    <>
      {stops.map((a) => (
        <Button
          key={a}
          variant="ghost"
          className="text-danger hover:text-danger"
          onClick={() => setAsking(a)}
        >
          {LABEL[a]}
        </Button>
      ))}
      {next ? (
        <Button onClick={() => void run(next)} loading={busy === next} disabled={busy !== null}>
          {LABEL[next]}
        </Button>
      ) : null}
      <ReasonDialog order={order} action={asking} onClose={() => setAsking(null)} />
    </>
  );
}

/** Re-fetches the queue every 30 s while the page is visible (and once on coming back to the tab). */
export function AutoRefresh({ seconds = 30 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = setInterval(() => {
        // Don't refresh under an open dialog or while staff are typing.
        if (document.querySelector("dialog[open]")) return;
        router.refresh();
      }, seconds * 1000);
    };
    const onVisibility = () => {
      if (document.hidden) clearInterval(timer);
      else {
        router.refresh();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router, seconds]);
  return null;
}
