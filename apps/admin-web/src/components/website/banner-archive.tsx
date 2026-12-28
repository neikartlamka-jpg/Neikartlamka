"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArrowCounterClockwise } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";
import { clientApi, errorMessage } from "@/lib/client-api";

/** Archive (it leaves the site at once; Undo for a few seconds) or restore one banner. */
export function BannerArchiveButton({
  id,
  title,
  archived,
}: {
  id: string;
  title: string;
  archived: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await clientApi.admin.bannerArchive({ id, archived: !archived });
          undoToast(
            archived
              ? ta("admin.banners.restoredToast", { name: title })
              : ta("admin.banners.archivedToast", { name: title }),
            async () => {
              await clientApi.admin.bannerArchive({ id, archived });
              router.refresh();
            },
          );
          router.refresh();
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      {archived ? (
        <ArrowCounterClockwise size={18} aria-hidden />
      ) : (
        <Archive size={18} aria-hidden />
      )}
      {archived ? ta("admin.website.restore") : ta("admin.website.archive")}
    </Button>
  );
}
