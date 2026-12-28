"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { SignOut as SignOutIcon } from "@phosphor-icons/react";
import { signOut } from "@/lib/auth-client";

export function SignOutButton({ className, iconOnly }: { className?: string; iconOnly?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      aria-label={iconOnly ? ta("admin.signout.label") : undefined}
      title={iconOnly ? ta("admin.signout.label") : undefined}
      onClick={async () => {
        setBusy(true);
        try {
          await signOut();
          // A full page load, so the browser acts on Clear-Site-Data (app/signed-out/route.ts).
          window.location.replace(`${process.env.NEXT_PUBLIC_ADMIN_BASE_PATH ?? ""}/signed-out`);
        } catch {
          router.replace("/signin");
          router.refresh();
        }
      }}
      className={
        className ??
        "inline-flex h-11 items-center gap-2 rounded-sm px-3 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink disabled:cursor-not-allowed disabled:text-ink-3 disabled:hover:bg-transparent"
      }
    >
      <SignOutIcon size={18} aria-hidden />{" "}
      {iconOnly ? null : busy ? ta("admin.signout.busy") : ta("admin.signout.label")}
    </button>
  );
}
