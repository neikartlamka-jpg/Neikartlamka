"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardText } from "@phosphor-icons/react";
import type { StockLocation } from "@toumun/contracts";
import { Button, Field, inputClass } from "@toumun/ui-web";
import { FormDialog } from "@/components/inventory/form-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";

/** "Start a count": choose the place, whether to skip items at zero, and an optional note. */
export function StartCountButton({
  places,
  variant = "primary",
}: {
  places: StockLocation[];
  variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const id = useId();
  const active = places.filter((p) => p.isActive);
  const [open, setOpen] = useState(false);
  const [locationId, setLocationId] = useState(
    active.find((p) => p.isDefault)?.id ?? active[0]?.id ?? "",
  );
  const [onlyWithStock, setOnlyWithStock] = useState(true);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const c = await clientApi.admin.inventory.startCount({
        locationId,
        onlyWithStock,
        note: note.trim(),
      });
      toast(ta("admin.inventory.counts.started"), "success");
      setOpen(false);
      router.push(`/inventory/counts/${c.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)} disabled={!active.length}>
        <ClipboardText size={18} aria-hidden />
        {ta("admin.inventory.counts.start")}
      </Button>
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={ta("admin.inventory.counts.startTitle")}
        description={ta("admin.inventory.counts.startDesc")}
        submitLabel={ta("admin.inventory.counts.start")}
        busy={busy}
        error={error}
        onSubmit={submit}
      >
        <div className="flex flex-col gap-4">
          <Field id={`${id}-place`} label={ta("admin.inventory.common.place")}>
            <select
              id={`${id}-place`}
              className={inputClass}
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
            >
              {active.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <label className="grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3">
            <input
              type="checkbox"
              checked={onlyWithStock}
              onChange={(e) => setOnlyWithStock(e.target.checked)}
              className="row-span-2 mt-0.5 size-5 accent-navy"
              aria-describedby={`${id}-only-hint`}
            />
            <span className="block text-body-sm font-medium text-ink">
              {ta("admin.inventory.counts.onlyWithStock")}
            </span>
            <span id={`${id}-only-hint`} className="block text-caption text-ink-3">
              {ta("admin.inventory.counts.onlyWithStockHint")}
            </span>
          </label>
          <Field
            id={`${id}-note`}
            label={ta("admin.inventory.common.note")}
            hint={ta("admin.inventory.common.noteHint")}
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
        </div>
      </FormDialog>
    </>
  );
}
