"use client";

import { ta } from "@toumun/i18n/admin";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { PencilSimple, Plus, Power, Package } from "@phosphor-icons/react";
import type { StockLocation } from "@toumun/contracts";
import { Button, Field, cn, inputClass } from "@toumun/ui-web";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormDialog } from "@/components/inventory/form-dialog";
import { toast } from "@/components/toast";
import { clientApi, errorMessage } from "@/lib/client-api";

/** Add a place, or change one (name, short code, address). */
export function LocationFormButton({
  place,
  size = "md",
}: {
  place?: StockLocation;
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(place?.name ?? "");
  const [code, setCode] = useState(place?.code ?? "");
  const [address, setAddress] = useState(place?.address ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await clientApi.admin.inventory.saveLocation({
        ...(place ? { id: place.id } : {}),
        name: name.trim(),
        code: code.trim().toUpperCase(),
        address: address.trim(),
      });
      toast(ta("admin.inventory.locations.saved"), "success");
      setOpen(false);
      if (!place) {
        setName("");
        setCode("");
        setAddress("");
      }
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {place ? (
        <Button
          variant="secondary"
          size={size}
          onClick={() => setOpen(true)}
          aria-label={ta("admin.inventory.locations.editFor", { name: place.name })}
        >
          <PencilSimple size={16} aria-hidden />
          {ta("admin.inventory.locations.edit")}
        </Button>
      ) : (
        <Button variant="primary" onClick={() => setOpen(true)}>
          <Plus size={18} aria-hidden />
          {ta("admin.inventory.locations.new")}
        </Button>
      )}
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={
          place
            ? ta("admin.inventory.locations.editTitle", { name: place.name })
            : ta("admin.inventory.locations.newTitle")
        }
        submitLabel={ta("admin.inventory.locations.save")}
        busy={busy}
        error={error}
        onSubmit={submit}
      >
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
          <Field
            id={`${id}-name`}
            label={ta("admin.inventory.locations.name")}
            hint={ta("admin.inventory.locations.nameHint")}
          >
            <input
              id={`${id}-name`}
              className={inputClass}
              value={name}
              maxLength={60}
              required
              onChange={(e) => setName(e.target.value)}
              aria-describedby={`${id}-name-hint`}
            />
          </Field>
          <Field
            id={`${id}-code`}
            label={ta("admin.inventory.locations.code")}
            hint={ta("admin.inventory.locations.codeHint")}
          >
            <input
              id={`${id}-code`}
              className={cn(inputClass, "num uppercase")}
              value={code}
              maxLength={12}
              required
              autoCapitalize="characters"
              spellCheck={false}
              onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9-]/g, ""))}
              aria-describedby={`${id}-code-hint`}
            />
          </Field>
          <Field
            id={`${id}-address`}
            label={ta("admin.inventory.locations.address")}
            className="sm:col-span-2"
          >
            <textarea
              id={`${id}-address`}
              className={cn(inputClass, "h-auto min-h-20 py-2.5")}
              rows={2}
              maxLength={200}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </Field>
        </div>
      </FormDialog>
    </>
  );
}

export function MakePackingButton({ place }: { place: StockLocation }) {
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.inventory.locations.makeDefault"),
        variant: "ghost",
        size: "sm",
        icon: <Package size={16} aria-hidden />,
      }}
      title={ta("admin.inventory.locations.makeDefaultTitle", { name: place.name })}
      body={ta("admin.inventory.locations.makeDefaultBody", { name: place.name })}
      confirmLabel={ta("admin.inventory.locations.makeDefault")}
      done={ta("admin.inventory.locations.madeDefault", { name: place.name })}
      onConfirm={() => clientApi.admin.inventory.setDefaultLocation({ id: place.id })}
    />
  );
}

export function TogglePlaceButton({ place }: { place: StockLocation }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (place.isActive)
    return (
      <ConfirmDialog
        trigger={{
          label: ta("admin.inventory.locations.turnOff"),
          variant: "ghost",
          size: "sm",
          icon: <Power size={16} aria-hidden />,
        }}
        title={ta("admin.inventory.locations.turnOffTitle", { name: place.name })}
        body={ta("admin.inventory.locations.turnOffBody")}
        confirmLabel={ta("admin.inventory.locations.turnOff")}
        destructive
        done={ta("admin.inventory.locations.turnedOff", { name: place.name })}
        onConfirm={() =>
          clientApi.admin.inventory.setLocationActive({ id: place.id, active: false })
        }
      />
    );
  return (
    <Button
      variant="secondary"
      size="sm"
      loading={busy}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await clientApi.admin.inventory.setLocationActive({ id: place.id, active: true });
          toast(ta("admin.inventory.locations.turnedOn", { name: place.name }), "success");
          router.refresh();
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <Power size={16} aria-hidden />
      {ta("admin.inventory.locations.turnOn")}
    </Button>
  );
}
