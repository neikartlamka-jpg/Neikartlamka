"use client";

import { ta } from "@toumun/i18n/admin";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { Supplier } from "@toumun/contracts";
import { Field, inputClass, cn } from "@toumun/ui-web";
import { FormDialog } from "@/components/inventory/form-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";

/** aria-describedby for a Field's input: its error when there is one, else its hint. */
export const described = (id: string, hint: boolean, error?: string | null) =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

type Values = {
  name: string;
  phone: string;
  email: string;
  address: string;
  gstin: string;
  supplies: string;
  notes: string;
};

const blank: Values = {
  name: "",
  phone: "",
  email: "",
  address: "",
  gstin: "",
  supplies: "",
  notes: "",
};

/**
 * Add or change a supplier. Used on the Suppliers page and inline on "Receive stock" (where the new supplier is
 * chosen straight away through onSaved).
 */
export function SupplierFormDialog({
  open,
  onClose,
  supplier,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  supplier?: Supplier;
  onSaved?: (s: Supplier) => void;
}) {
  const router = useRouter();
  const [v, setV] = useState<Values>(() => from(supplier));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setV(from(supplier));
      setError(null);
      setNameError(null);
    }
  }
  const set = (k: keyof Values) => (e: { target: { value: string } }) =>
    setV((o) => ({ ...o, [k]: e.target.value }));

  async function submit(e: FormEvent<HTMLFormElement>) {
    if (v.name.trim().length < 2) {
      setNameError(ta("admin.inventory.suppliers.errName"));
      (e.currentTarget.elements.namedItem("name") as HTMLInputElement | null)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setNameError(null);
    try {
      const s = await clientApi.admin.inventory.saveSupplier({
        ...(supplier ? { id: supplier.id } : {}),
        name: v.name.trim(),
        phone: v.phone.trim(),
        email: v.email.trim(),
        address: v.address.trim(),
        gstin: v.gstin.trim().toUpperCase(),
        supplies: v.supplies.trim(),
        notes: v.notes.trim(),
      });
      toast(
        supplier ? ta("admin.inventory.suppliers.saved") : ta("admin.inventory.suppliers.created"),
        "success",
      );
      onSaved?.(s);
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
      open={open}
      onClose={onClose}
      title={
        supplier
          ? ta("admin.inventory.suppliers.editTitle")
          : ta("admin.inventory.suppliers.newTitle")
      }
      submitLabel={ta("admin.inventory.suppliers.save")}
      busy={busy}
      error={error}
      onSubmit={submit}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="sup-name"
          label={ta("admin.inventory.suppliers.name")}
          error={nameError}
          className="sm:col-span-2"
        >
          <input
            id="sup-name"
            name="name"
            className={inputClass}
            value={v.name}
            onChange={set("name")}
            maxLength={120}
            required
            autoComplete="organization"
            aria-invalid={nameError ? true : undefined}
            aria-describedby={described("sup-name", false, nameError)}
          />
        </Field>
        <Field
          id="sup-phone"
          label={ta("admin.inventory.suppliers.phone")}
          hint={ta("admin.inventory.suppliers.phoneHint")}
        >
          <input
            id="sup-phone"
            className={cn(inputClass, "num")}
            value={v.phone}
            onChange={set("phone")}
            inputMode="tel"
            autoComplete="tel"
            maxLength={20}
            aria-describedby="sup-phone-hint"
          />
        </Field>
        <Field id="sup-email" label={ta("admin.inventory.suppliers.email")}>
          <input
            id="sup-email"
            type="email"
            className={inputClass}
            value={v.email}
            onChange={set("email")}
            autoComplete="email"
            maxLength={254}
          />
        </Field>
        <Field
          id="sup-address"
          label={ta("admin.inventory.suppliers.address")}
          className="sm:col-span-2"
        >
          <textarea
            id="sup-address"
            className={cn(inputClass, "h-auto min-h-20 py-2.5")}
            value={v.address}
            onChange={set("address")}
            rows={2}
            maxLength={300}
            autoComplete="street-address"
          />
        </Field>
        <Field
          id="sup-gstin"
          label={ta("admin.inventory.suppliers.gstin")}
          hint={ta("admin.inventory.suppliers.gstinHint")}
          className="sm:col-span-2"
        >
          <input
            id="sup-gstin"
            className={cn(inputClass, "num uppercase")}
            value={v.gstin}
            onChange={set("gstin")}
            maxLength={15}
            autoCapitalize="characters"
            spellCheck={false}
            aria-describedby="sup-gstin-hint"
          />
        </Field>
        <Field
          id="sup-supplies"
          label={ta("admin.inventory.suppliers.supplies")}
          hint={ta("admin.inventory.suppliers.suppliesHint")}
          className="sm:col-span-2"
        >
          <input
            id="sup-supplies"
            className={inputClass}
            value={v.supplies}
            onChange={set("supplies")}
            maxLength={300}
            aria-describedby="sup-supplies-hint"
          />
        </Field>
        <Field
          id="sup-notes"
          label={ta("admin.inventory.suppliers.notes")}
          hint={ta("admin.inventory.suppliers.notesHint")}
          className="sm:col-span-2"
        >
          <textarea
            id="sup-notes"
            className={cn(inputClass, "h-auto min-h-20 py-2.5")}
            value={v.notes}
            onChange={set("notes")}
            rows={3}
            maxLength={1000}
            aria-describedby="sup-notes-hint"
          />
        </Field>
      </div>
    </FormDialog>
  );
}

function from(s?: Supplier): Values {
  if (!s) return blank;
  return {
    name: s.name,
    phone: s.phone ?? "",
    email: s.email ?? "",
    address: s.address ?? "",
    gstin: s.gstin ?? "",
    supplies: s.supplies ?? "",
    notes: s.notes ?? "",
  };
}
