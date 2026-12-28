"use client";

import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArrowCounterClockwise, House, HouseLine } from "@phosphor-icons/react";
import type { AdminCollectionRow } from "@toumun/contracts";
import { Button, cn } from "@toumun/ui-web";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";
import { clientApi, errorMessage } from "@/lib/client-api";

type Row = Pick<AdminCollectionRow, "id" | "title" | "onHomepage" | "archivedAt">;

const linkBtn =
  "inline-flex h-11 items-center gap-1.5 rounded-sm px-3 text-body-sm font-medium whitespace-nowrap transition-colors disabled:opacity-50";

/**
 * "Show on homepage" / "Remove from homepage": changes the homepage DRAFT (the site changes when the draft is
 * published on the homepage manager; the toast links there).
 */
export function CollectionHomepageButton({
  c,
  variant = "link",
}: {
  c: Row;
  variant?: "link" | "button";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const show = c.onHomepage === "no";
  if (c.archivedAt) return null;
  const run = async () => {
    setBusy(true);
    try {
      await clientApi.admin.collectionHomepage({ id: c.id, show });
      toast(
        show
          ? ta("admin.collections.addedToHomepage", { name: c.title })
          : ta("admin.collections.removedFromHomepage", { name: c.title }),
        "success",
        {
          ms: 8000,
          action: {
            label: ta("admin.collections.openHomepage"),
            run: () => router.push("/website/homepage"),
          },
        },
      );
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const icon = show ? <House size={16} aria-hidden /> : <HouseLine size={16} aria-hidden />;
  const label = show
    ? ta("admin.collections.showOnHomepage")
    : ta("admin.collections.removeFromHomepage");
  if (variant === "button")
    return (
      <Button variant="secondary" loading={busy} onClick={() => void run()} className="w-full">
        {icon}
        {label}
      </Button>
    );
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void run()}
      className={cn(linkBtn, "text-navy hover:bg-navy-subtle")}
    >
      {icon}
      {label}
      <span className="sr-only">: {c.title}</span>
    </button>
  );
}

/** Archive (with Undo) or restore a collection. */
export function CollectionArchiveButton({
  c,
  variant = "link",
}: {
  c: Row;
  variant?: "link" | "button";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const archived = Boolean(c.archivedAt);
  const run = async () => {
    setBusy(true);
    try {
      await clientApi.admin.collectionArchive({ id: c.id, archived: !archived });
      undoToast(
        archived
          ? ta("admin.collections.restoredToast", { name: c.title })
          : ta("admin.collections.archivedToast", { name: c.title }),
        async () => {
          await clientApi.admin.collectionArchive({ id: c.id, archived });
          router.refresh();
        },
      );
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const icon = archived ? (
    <ArrowCounterClockwise size={16} aria-hidden />
  ) : (
    <Archive size={16} aria-hidden />
  );
  const label = archived ? ta("admin.website.restore") : ta("admin.website.archive");
  if (variant === "button")
    return (
      <Button variant="secondary" loading={busy} onClick={() => void run()}>
        {icon}
        {label}
      </Button>
    );
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void run()}
      className={cn(linkBtn, "text-ink-2 hover:bg-sunken hover:text-ink")}
    >
      {icon}
      {label}
      <span className="sr-only">: {c.title}</span>
    </button>
  );
}
