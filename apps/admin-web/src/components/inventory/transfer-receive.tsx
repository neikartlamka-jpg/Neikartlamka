"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle } from "@phosphor-icons/react";
import type { TransferDetail } from "@toumun/contracts";
import { Button, Field, cn, inputClass } from "@toumun/ui-web";
import { FormDialog } from "@/components/inventory/form-dialog";
import { Thumb } from "@/components/ui";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";

/** "Mark received": what arrived per item (starts at what was sent), a note per line and one for the delivery. */
export function ReceiveTransferButton({ t }: { t: TransferDetail }) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(t.items.map((i) => [i.variantId, String(i.qtySent)])),
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (t.items.some((i) => !/^\d+$/.test(qty[i.variantId] ?? ""))) {
      setError(ta("admin.inventory.stockIn.errQty"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.inventory.receiveTransfer({
        id: t.id,
        note: note.trim(),
        items: t.items.map((i) => ({
          variantId: i.variantId,
          qtyReceived: Number(qty[i.variantId]),
          note: (notes[i.variantId] ?? "").trim(),
        })),
      });
      toast(ta("admin.inventory.transfers.received"), "success");
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)}>
        <CheckCircle size={18} aria-hidden />
        {ta("admin.inventory.transfers.receive")}
      </Button>
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={ta("admin.inventory.transfers.receiveTitle", { to: t.toName })}
        description={ta("admin.inventory.transfers.receiveDesc")}
        submitLabel={ta("admin.inventory.transfers.confirmReceive")}
        busy={busy}
        error={error}
        onSubmit={submit}
        wide
      >
        <ul className="flex flex-col gap-3">
          {t.items.map((i) => {
            const name = `${i.title}, ${i.variantLabel}`;
            const raw = qty[i.variantId] ?? "";
            const got = /^\d+$/.test(raw) ? Number(raw) : null;
            const diff = got === null ? 0 : got - i.qtySent;
            return (
              <li key={i.variantId} className="rounded-sm border border-line p-3">
                <div className="flex items-center gap-3">
                  <Thumb imageKey={i.imageKey} />
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-1 font-medium text-ink">{i.title}</p>
                    <p className="truncate text-caption text-ink-3">
                      {i.variantLabel} · {i.sku}
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-[6rem_7rem_minmax(0,1fr)] sm:items-end">
                  <div>
                    <p className="text-caption text-ink-3">
                      {ta("admin.inventory.transfers.sentQty")}
                    </p>
                    <p className="num flex h-11 items-center text-body font-semibold">
                      {i.qtySent}
                    </p>
                  </div>
                  <label className="flex flex-col gap-1">
                    <span className="text-caption text-ink-3">
                      {ta("admin.inventory.transfers.receivedQty")}
                    </span>
                    <input
                      className={cn(inputClass, "num text-right")}
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={raw}
                      onChange={(e) =>
                        setQty((q) => ({
                          ...q,
                          [i.variantId]: e.target.value.replace(/\D/g, "").slice(0, 6),
                        }))
                      }
                      aria-label={`${ta("admin.inventory.transfers.receivedQty")}, ${name}`}
                      aria-describedby={`${id}-${i.variantId}-d`}
                    />
                  </label>
                  <p
                    id={`${id}-${i.variantId}-d`}
                    className={cn(
                      "col-span-2 text-body-sm sm:col-span-1 sm:pb-3",
                      diff < 0 ? "text-danger" : diff > 0 ? "text-warning" : "text-success",
                    )}
                  >
                    {diff < 0
                      ? ta("admin.inventory.transfers.diffShort", { count: -diff, place: t.toName })
                      : diff > 0
                        ? ta("admin.inventory.transfers.diffExtra", {
                            count: diff,
                            place: t.toName,
                          })
                        : ta("admin.inventory.transfers.diffNone")}
                  </p>
                </div>
                {diff !== 0 ? (
                  <input
                    className={cn(inputClass, "mt-3")}
                    value={notes[i.variantId] ?? ""}
                    maxLength={200}
                    placeholder={ta("admin.inventory.transfers.lineNotePlaceholder")}
                    onChange={(e) => setNotes((n) => ({ ...n, [i.variantId]: e.target.value }))}
                    aria-label={ta("admin.inventory.transfers.lineNote", { name })}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
        <Field
          id={`${id}-note`}
          label={ta("admin.inventory.transfers.overallNote")}
          hint={ta("admin.inventory.common.noteHint")}
          className="mt-4"
        >
          <input
            id={`${id}-note`}
            className={inputClass}
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
            aria-describedby={`${id}-note-hint`}
          />
        </Field>
      </FormDialog>
    </>
  );
}
