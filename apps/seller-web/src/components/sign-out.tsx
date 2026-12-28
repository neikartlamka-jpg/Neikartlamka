"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SignOut as SignOutIcon } from "@phosphor-icons/react";
import { ts } from "@toumun/i18n/seller";
import { signOut } from "@/lib/auth-client";

export function SignOutButton({ className }: { className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await signOut();
          // A full page load, so the browser acts on Clear-Site-Data (app/signed-out/route.ts).
          window.location.replace("/signed-out");
        } catch {
          router.replace("/signin");
          router.refresh();
        }
      }}
      className={
        className ??
        "inline-flex h-11 items-center gap-2 rounded-sm px-3 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink disabled:opacity-50"
      }
    >
      <SignOutIcon size={18} aria-hidden />{" "}
      {busy ? ts("seller.account.signingOut") : ts("seller.common.signOut")}
    </button>
  );
}
