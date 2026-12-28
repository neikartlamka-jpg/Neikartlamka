"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ts } from "@toumun/i18n/seller";

/** Taking orders or not, right now. A switch, because it takes effect at once. */
export function OpenToggle({ isOpen }: { isOpen: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(isOpen);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2.5">
      {/* Phones narrower than 360 px (e.g. 320 px) show only the switch, so the whole top bar fits. */}
      <span
        aria-hidden="true"
        className="text-body-sm whitespace-nowrap text-ink-2 max-[359px]:hidden"
      >
        <span className="sm:hidden">{open ? ts("seller.common.open") : ts("seller.shell.closed")}</span>
        <span className="hidden sm:inline">{open ? ts("seller.shell.takingOrders") : ts("seller.shell.closedForNow")}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={open}
        aria-label={ts("seller.shell.takingOrders")}
        disabled={busy}
        onClick={async () => {
          const next = !open;
          setOpen(next);
          setBusy(true);
          setError(null);
          try {
            await clientApi.seller.setOpen({ isOpen: next });
            router.refresh();
          } catch (e) {
            setOpen(!next);
            setError(errorMessage(e));
          } finally {
            setBusy(false);
          }
        }}
        className={cn(
          "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors duration-150 before:absolute before:-inset-2 before:content-['']",
          open ? "bg-success" : "bg-control",
        )}
      >
        <span
          className={cn(
            "inline-block size-5 rounded-full bg-white shadow-e1 transition-transform duration-150",
            open ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
      {error ? (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
