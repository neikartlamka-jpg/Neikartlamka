"use client";

/**
 * Help articles for one audience, grouped by category in the order the help centre shows them. Staff move an
 * article up or down inside its category (buttons or the grip), then save the order; archive and restore come
 * with "Undo".
 */
import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArrowCounterClockwise, ArrowSquareOut } from "@phosphor-icons/react";
import type { AdminHelpArticle, HelpAudience } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { Chip } from "@/components/ui";
import { undoToast } from "@/components/undo-toast";
import { clientApi, errorMessage } from "@/lib/client-api";
import { agoInline } from "./when";
import {
  DragHandle,
  ReorderButtons,
  moveItem,
  movedText,
  useAnnouncer,
  useDragReorder,
  useRefocus,
} from "./reorder";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const siteUrl = (href: string) => (href.startsWith("/") ? `${SITE}${href}` : href);

/** Categories in order of their first article; articles keep their order inside each. */
function group(items: AdminHelpArticle[]) {
  const out: { category: string; items: AdminHelpArticle[] }[] = [];
  for (const a of items) {
    const g = out.find((x) => x.category === a.category);
    if (g) g.items.push(a);
    else out.push({ category: a.category, items: [a] });
  }
  return out;
}

const flatten = (groups: { items: AdminHelpArticle[] }[]) => groups.flatMap((g) => g.items);

export function HelpList({
  items,
  audience,
  reorderable,
}: {
  items: AdminHelpArticle[];
  audience: HelpAudience;
  /** Only the full list (no search, archived hidden) can be reordered. */
  reorderable: boolean;
}) {
  const router = useRouter();
  const initial = [...items].sort((a, b) => a.sort - b.sort);
  const [order, setOrder] = useState(() => flatten(group(initial)).map((a) => a.id));
  const [seen, setSeen] = useState(items);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { announce, Live } = useAnnouncer();
  const refocus = useRefocus();

  const base = flatten(group(initial)).map((a) => a.id);
  if (items !== seen) {
    setSeen(items);
    setOrder(base);
  }
  const byId = new Map(items.map((a) => [a.id, a]));
  const ordered = order.map((id) => byId.get(id)).filter((a): a is AdminHelpArticle => Boolean(a));
  const groups = group(ordered);
  const dirty = order.join() !== base.join();

  function moveInGroup(category: string, from: number, to: number, via?: "up" | "down") {
    const g = groups.find((x) => x.category === category);
    if (!g) return;
    const moved = g.items[from];
    if (!moved) return;
    const nextGroups = groups.map((x) =>
      x.category === category ? { ...x, items: moveItem(x.items, from, to) } : x,
    );
    setOrder(flatten(nextGroups).map((a) => a.id));
    announce(movedText(moved.title, to, g.items.length));
    if (via) refocus(moved.id, via);
  }

  async function saveOrder() {
    setSaving(true);
    try {
      await clientApi.admin.helpArticleReorder({ audience, ids: order });
      toast(ta("admin.website.orderSaved"));
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setSaving(false);
    }
  }

  async function archive(a: AdminHelpArticle, archived: boolean) {
    setBusyId(a.id);
    try {
      await clientApi.admin.helpArticleArchive({ id: a.id, archived });
      router.refresh();
      const text = archived
        ? ta("admin.helpArticles.archived", { title: a.title })
        : ta("admin.helpArticles.restored", { title: a.title });
      undoToast(text, async () => {
        await clientApi.admin.helpArticleArchive({ id: a.id, archived: !archived });
        router.refresh();
      });
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="flex flex-col">
      {groups.map((g) => (
        <GroupList
          key={g.category}
          category={g.category}
          items={g.items}
          reorderable={reorderable && !saving}
          busyId={busyId}
          onMove={(from, to, via) => moveInGroup(g.category, from, to, via)}
          onArchive={archive}
        />
      ))}
      <Live />
      <SaveBar
        dirty={dirty}
        saving={saving}
        message={ta("admin.website.orderChanged")}
        saveLabel={ta("admin.website.saveOrder")}
        onSave={() => void saveOrder()}
        onDiscard={() => setOrder(base)}
      />
    </div>
  );
}

function GroupList({
  category,
  items,
  reorderable,
  busyId,
  onMove,
  onArchive,
}: {
  category: string;
  items: AdminHelpArticle[];
  reorderable: boolean;
  busyId: string | null;
  onMove: (from: number, to: number, via?: "up" | "down") => void;
  onArchive: (a: AdminHelpArticle, archived: boolean) => void;
}) {
  const { bindList, start, dragIndex, overIndex } = useDragReorder((from, to) => onMove(from, to));
  const headingId = `cat-${category.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
  return (
    <section aria-labelledby={headingId} className="border-t border-line first:border-t-0">
      <h2
        id={headingId}
        className="bg-head tracking-wide flex items-center gap-2 px-4 py-2.5 text-caption font-semibold text-ink-2 uppercase"
      >
        {category}
        <span className="num font-normal text-ink-3 normal-case">({items.length})</span>
      </h2>
      <ul ref={bindList} className="divide-y divide-line">
        {items.map((a, i) => {
          const state = a.archivedAt ? "archived" : a.isPublished ? "published" : "draft";
          return (
            <li
              key={a.id}
              data-reorder-key={a.id}
              className={cn(
                "flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 sm:flex-nowrap sm:gap-y-2 sm:pl-2",
                dragIndex === i && "bg-navy-subtle/60",
                overIndex === i && dragIndex !== i && "shadow-[inset_0_2px_0_var(--color-navy)]",
              )}
            >
              {reorderable && items.length > 1 ? (
                <span className="-ml-2 flex shrink-0 items-center sm:ml-0">
                  <DragHandle
                    name={a.title}
                    onPointerDown={(e) => start(e, i)}
                    disabled={items.length < 2}
                  />
                  <ReorderButtons index={i} count={items.length} name={a.title} onMove={onMove} />
                </span>
              ) : null}
              <div
                className={cn(
                  "order-first min-w-0 basis-full sm:order-none sm:flex-1 sm:basis-auto",
                  reorderable && items.length < 2 && "sm:pl-32",
                )}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Link
                    href={`/website/help/${a.id}`}
                    className="text-body-sm font-medium break-words text-ink hover:text-navy hover:underline"
                  >
                    {a.title}
                  </Link>
                  {state === "draft" ? (
                    <Chip tone="neutral">{ta("admin.helpArticles.state.draft")}</Chip>
                  ) : state === "archived" ? (
                    <Chip tone="warning">{ta("admin.helpArticles.state.archived")}</Chip>
                  ) : (
                    <Chip tone="success">{ta("admin.helpArticles.state.published")}</Chip>
                  )}
                </div>
                <p className="mt-0.5 text-caption break-all text-ink-3">
                  <span className="font-mono">{a.slug}</span>
                  {" · "}
                  {ta("admin.website.updated", { when: agoInline(a.updatedAt) })}
                </p>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-1">
                {a.href && state === "published" ? (
                  <a
                    href={siteUrl(a.href)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-11 items-center gap-1.5 rounded-sm px-2.5 text-body-sm font-medium text-navy hover:bg-navy-subtle"
                  >
                    <ArrowSquareOut size={16} aria-hidden />
                    <span className="max-sm:sr-only">{ta("admin.website.viewOnSite")}</span>
                    <span className="sr-only">
                      : {a.title} {ta("admin.common.opensInNewTab")}
                    </span>
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={busyId === a.id}
                  onClick={() => onArchive(a, !a.archivedAt)}
                  className="inline-flex h-11 items-center gap-1.5 rounded-sm px-2.5 text-body-sm font-medium text-ink-2 hover:bg-sunken hover:text-ink disabled:opacity-50"
                >
                  {a.archivedAt ? (
                    <ArrowCounterClockwise size={16} aria-hidden />
                  ) : (
                    <Archive size={16} aria-hidden />
                  )}
                  <span className="max-sm:sr-only">
                    {a.archivedAt ? ta("admin.website.restore") : ta("admin.website.archive")}
                  </span>
                  <span className="sr-only">: {a.title}</span>
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
