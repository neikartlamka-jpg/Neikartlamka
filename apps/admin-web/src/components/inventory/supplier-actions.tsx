"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArrowCounterClockwise, PencilSimple, Plus } from "@phosphor-icons/react";
import type { Supplier } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { SupplierFormDialog } from "@/components/inventory/supplier-form";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";
import { clientApi, errorMessage } from "@/lib/client-api";

export function NewSupplierButton({ variant = "primary" }: { variant?: "primary" | "secondary" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <Plus size={18} aria-hidden />
        {ta("admin.inventory.suppliers.new")}
      </Button>
      <SupplierFormDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function EditSupplierButton({
  supplier,
  size = "md",
}: {
  supplier: Supplier;
  size?: "sm" | "md";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        size={size}
        onClick={() => setOpen(true)}
        aria-label={
          size === "sm" ? `${ta("admin.inventory.suppliers.edit")}: ${supplier.name}` : undefined
        }
      >
        <PencilSimple size={16} aria-hidden />
        {ta("admin.inventory.suppliers.edit")}
      </Button>
      <SupplierFormDialog open={open} onClose={() => setOpen(false)} supplier={supplier} />
    </>
  );
}

/** Archive (with Undo) or restore. Archiving hides the supplier from new deliveries; nothing is deleted. */
export function ArchiveSupplierButton({
  id,
  name,
  archived,
  size = "md",
}: {
  id: string;
  name: string;
  archived: boolean;
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function run(next: boolean) {
    await clientApi.admin.inventory.archiveSupplier({ id, archived: next });
    router.refresh();
  }
  return (
    <Button
      variant="ghost"
      size={size}
      loading={busy}
      disabled={busy}
      aria-label={`${archived ? ta("admin.inventory.suppliers.restore") : ta("admin.inventory.suppliers.archive")}: ${name}`}
      onClick={async () => {
        setBusy(true);
        try {
          await run(!archived);
          if (archived) toast(ta("admin.inventory.suppliers.restored", { name }), "success");
          else undoToast(ta("admin.inventory.suppliers.archived", { name }), () => run(false));
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      {archived ? (
        <ArrowCounterClockwise size={16} aria-hidden />
      ) : (
        <Archive size={16} aria-hidden />
      )}
      {archived ? ta("admin.inventory.suppliers.restore") : ta("admin.inventory.suppliers.archive")}
    </Button>
  );
}
