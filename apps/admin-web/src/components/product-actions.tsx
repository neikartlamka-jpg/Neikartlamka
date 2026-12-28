"use client";

/**
 * Hide a product (reason required, shown to the seller; "Undo" for a few seconds) and put a hidden one back.
 * Used in the product list rows and on the product page.
 */
import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowCounterClockwise, EyeSlash } from "@phosphor-icons/react";
import { buttonClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "./confirm-dialog";
import { useCan } from "./staff";
import { toast } from "./toast";

export function HideProduct({
  id,
  title,
  size = "sm",
}: {
  id: string;
  title: string;
  size?: "sm" | "md";
}) {
  if (!useCan("catalog.manage")) return null;
  return (
    <ConfirmDialog
      trigger={{
        label: ta("admin.prod.hide.button"),
        variant: "secondary",
        size,
        icon: <EyeSlash size={16} aria-hidden />,
      }}
      title={ta("admin.prod.hide.title", { title })}
      body={ta("admin.prod.hide.body")}
      confirmLabel={ta("admin.prod.hide.confirm")}
      destructive
      reason="required"
      reasonLabel={ta("admin.prod.hide.reasonLabel")}
      reasonHint={ta("admin.prod.hide.reasonHint")}
      done={ta("admin.prod.hide.done")}
      onConfirm={async (reason) => clientApi.admin.catalog.hide({ id, reason: reason ?? "" })}
      undo={async () => clientApi.admin.catalog.restore({ id, undo: true })}
    />
  );
}

export function RestoreProduct({
  id,
  size = "sm",
  variant = "secondary",
}: {
  id: string;
  size?: "sm" | "md";
  variant?: "primary" | "secondary";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!useCan("catalog.manage")) return null;
  return (
    <button
      type="button"
      className={buttonClass({ variant, size })}
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={async () => {
        setBusy(true);
        try {
          await clientApi.admin.catalog.restore({ id });
          toast(ta("admin.prod.restore.done"));
          router.refresh();
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      <ArrowCounterClockwise size={16} aria-hidden />
      {ta("admin.prod.restore.button")}
    </button>
  );
}
