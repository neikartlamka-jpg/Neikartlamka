"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { SignOut as SignOutIcon } from "@phosphor-icons/react";
import { useT } from "@toumun/i18n/react";
import { Button } from "@toumun/ui-web";
import { signOut } from "@/lib/auth-client";

export function SignOutButton() {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      full
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await signOut();
        } finally {
          router.replace("/");
          router.refresh();
        }
      }}
    >
      {busy ? null : <SignOutIcon size={18} aria-hidden />} {t("account.signOut")}
    </Button>
  );
}
