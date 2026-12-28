"use client";

/**
 * The banners of one state tab. Live and scheduled banners can be put in order (drag, or Move up / Move down
 * from the keyboard) and the order saved; any banner can be archived (with Undo) or restored.
 */
import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArrowCounterClockwise,
  Link as LinkIcon,
  MapPin,
  PencilSimple,
  CalendarBlank,
} from "@phosphor-icons/react";
import type { AdminBannerRow } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";
import { Chip } from "@/components/ui";
import { clientApi, errorMessage } from "@/lib/client-api";
import { BannerThumb } from "./banner-slide";
import { BANNER_STATE, schedule, targeting } from "./banner-state";
import {
  DragHandle,
  moveItem,
  movedText,
  ReorderButtons,
  useAnnouncer,
  useDragReorder,
  useRefocus,
} from "./reorder";

export function BannerList({
  items,
  /** Live and scheduled banners in their current order: reordering this tab keeps the others in place. */
  orderable,
}: {
  items: AdminBannerRow[];
  orderable: AdminBannerRow[] | null;
}) {
  const router = useRouter();
  const [list, setList] = useState(items);
  const [busy, setBusy] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seen, setSeen] = useState(items);
  const { announce, Live } = useAnnouncer();
  const refocus = useRefocus();
  // New data from the server (after a save or archive): start from it.
  if (items !== seen) {
    setSeen(items);
    setList(items);
  }
  const canOrder = orderable !== null && list.length > 1;
  const dirty = list.map((b) => b.id).join() !== items.map((b) => b.id).join();

  const move = (from: number, to: number, via?: "up" | "down") => {
    const b = list[from];
    if (!b) return;
    setList(moveItem(list, from, to));
    announce(movedText(b.title, to, list.length));
    if (via) refocus(b.id, via);
  };
  const {
    bindList,
    start: dragStart,
    dragIndex,
    overIndex,
  } = useDragReorder((from, to) => move(from, to));

  async function saveOrder() {
    if (!orderable) return;
    // Put this tab's banners, in their new order, into the slots they held in the full live + scheduled order.
    const mine = new Set(list.map((b) => b.id));
    const queue = list.map((b) => b.id);
    const ids = orderable.map((b) => (mine.has(b.id) ? queue.shift()! : b.id));
    setSaving(true);
    try {
      await clientApi.admin.bannerReorder({ ids });
      toast(ta("admin.website.orderSaved"));
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  }

  async function archive(b: AdminBannerRow, archived: boolean) {
    setBusy(b.id);
    try {
      await clientApi.admin.bannerArchive({ id: b.id, archived });
      undoToast(
        archived
          ? ta("admin.banners.archivedToast", { name: b.title })
          : ta("admin.banners.restoredToast", { name: b.title }),
        async () => {
          await clientApi.admin.bannerArchive({ id: b.id, archived: !archived });
          router.refresh();
        },
      );
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <ol ref={bindList} className="flex flex-col" aria-label={ta("admin.banners.listLabel")}>
        {list.map((b, i) => {
          const sponsored = b.isSponsored || b.hasLiveAd;
          const st = BANNER_STATE[b.state];
          return (
            <li
              key={b.id}
              data-reorder-key={b.id}
              className={cn(
                "border-b border-line bg-surface last:border-b-0",
                dragIndex === i && "bg-navy-subtle/60",
                overIndex === i && dragIndex !== i && "shadow-[inset_0_2px_0_var(--color-navy)]",
              )}
            >
              <div className="flex flex-col gap-3 p-4 md:flex-row md:items-center md:gap-4">
                <div className="flex min-w-0 items-center gap-2 md:w-[17rem] md:shrink-0 lg:w-[20rem]">
                  {canOrder ? (
                    <span className="flex shrink-0 items-center max-md:hidden">
                      <DragHandle name={b.title} onPointerDown={(e) => dragStart(e, i)} />
                      <span
                        className="num w-5 text-center text-caption font-semibold text-ink-3"
                        aria-hidden="true"
                      >
                        {i + 1}
                      </span>
                    </span>
                  ) : null}
                  <BannerThumb
                    imageKey={b.imageKey}
                    alt={b.alt}
                    title={b.title}
                    className="min-w-0 flex-1"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 text-body font-semibold break-words text-ink">
                      <Link href={`/website/banners/${b.id}`} className="hover:underline">
                        {b.title}
                      </Link>
                    </h3>
                    <Chip tone={st.tone}>{st.label}</Chip>
                    {sponsored ? (
                      <Chip tone="warning">{ta("admin.banners.sponsoredChip")}</Chip>
                    ) : null}
                    {!b.imageKey ? <Chip>{ta("admin.banners.textBanner")}</Chip> : null}
                  </div>
                  {b.subtitle ? (
                    <p className="mt-0.5 line-clamp-1 text-body-sm text-ink-2">{b.subtitle}</p>
                  ) : null}
                  <ul className="mt-1.5 flex flex-col gap-1 text-caption text-ink-3 sm:flex-row sm:flex-wrap sm:gap-x-4">
                    <li className="flex min-w-0 items-center gap-1.5">
                      <LinkIcon size={14} aria-hidden className="shrink-0" />
                      <span className="sr-only">{ta("admin.banners.link")}: </span>
                      <span className="font-mono truncate">{b.href}</span>
                    </li>
                    <li className="flex items-center gap-1.5">
                      <CalendarBlank size={14} aria-hidden className="shrink-0" />
                      {schedule(b)}
                    </li>
                    <li className="flex items-center gap-1.5">
                      <MapPin size={14} aria-hidden className="shrink-0" />
                      <span className="sr-only">{ta("admin.banners.whoSection")}: </span>
                      {targeting(b)}
                    </li>
                  </ul>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1 md:justify-end">
                  {canOrder ? (
                    <ReorderButtons index={i} count={list.length} name={b.title} onMove={move} />
                  ) : null}
                  <Link
                    href={`/website/banners/${b.id}`}
                    className="inline-flex h-11 items-center gap-1.5 rounded-sm px-3 text-body-sm font-medium text-navy hover:bg-navy-subtle"
                  >
                    <PencilSimple size={16} aria-hidden />
                    {ta("admin.website.edit")}
                    <span className="sr-only">: {b.title}</span>
                  </Link>
                  <button
                    type="button"
                    disabled={busy === b.id}
                    onClick={() => void archive(b, !b.archivedAt)}
                    className="inline-flex h-11 items-center gap-1.5 rounded-sm px-3 text-body-sm font-medium text-ink-2 hover:bg-sunken hover:text-ink disabled:opacity-50"
                  >
                    {b.archivedAt ? (
                      <ArrowCounterClockwise size={16} aria-hidden />
                    ) : (
                      <Archive size={16} aria-hidden />
                    )}
                    {b.archivedAt ? ta("admin.website.restore") : ta("admin.website.archive")}
                    <span className="sr-only">: {b.title}</span>
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <Live />
      {canOrder ? (
        <SaveBar
          dirty={dirty}
          saving={saving}
          message={ta("admin.website.orderChanged")}
          saveLabel={ta("admin.website.saveOrder")}
          onSave={() => void saveOrder()}
          onDiscard={() => setList(items)}
        />
      ) : null}
    </>
  );
}
