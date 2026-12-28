"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { ConfirmDialog } from "../confirm-dialog";
import { toast } from "../toast";
import { CopyLink } from "./copy-link";

/** Send a new link (the old one stops working) or cancel a waiting invitation. */
export function InviteActions({ id, email }: { id: string; email: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await clientApi.admin.staff.resendInvite({ id });
              setLink(r.devLink);
              toast(ta("admin.staff.resent"));
              router.refresh();
            } catch (e) {
              toast(errorMessage(e), "error");
            } finally {
              setBusy(false);
            }
          }}
        >
          {ta("admin.staff.resend")}
          <span className="sr-only"> · {email}</span>
        </Button>
        <ConfirmDialog
          trigger={{
            label: (
              <>
                {ta("admin.staff.revoke")}
                <span className="sr-only"> · {email}</span>
              </>
            ),
            variant: "ghost",
          }}
          title={ta("admin.staff.revokeTitle", { email })}
          body={ta("admin.staff.revokeBody")}
          confirmLabel={ta("admin.staff.revoke")}
          destructive
          reason="required"
          done={ta("admin.staff.revokeDone")}
          onConfirm={(reason) => clientApi.admin.staff.revokeInvite({ id, reason: reason ?? "" })}
        />
      </div>
      {link ? (
        <div className="rounded-sm border border-warning/30 bg-warning-subtle p-3">
          <p className="text-caption text-warning">{ta("admin.staff.devLink")}</p>
          <CopyLink link={link} />
        </div>
      ) : null}
    </div>
  );
}
