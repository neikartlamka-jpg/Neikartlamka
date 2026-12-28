"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArrowCounterClockwise } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";
import { clientApi, errorMessage } from "@/lib/client-api";

/** Archive (hide from the help centre) or restore one article, with "Undo". */
export function HelpArchiveButton({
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
      variant="ghost"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await clientApi.admin.helpArticleArchive({ id, archived: !archived });
          router.refresh();
          undoToast(
            archived
              ? ta("admin.helpArticles.restored", { title })
              : ta("admin.helpArticles.archived", { title }),
            async () => {
              await clientApi.admin.helpArticleArchive({ id, archived });
              router.refresh();
            },
          );
        } catch (e) {
          toast(errorMessage(e), "error");
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? null : archived ? (
        <ArrowCounterClockwise size={18} aria-hidden />
      ) : (
        <Archive size={18} aria-hidden />
      )}
      {archived ? ta("admin.website.restore") : ta("admin.website.archive")}
    </Button>
  );
}
