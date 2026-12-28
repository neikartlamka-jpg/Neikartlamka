"use client";

/**
 * The category tree editor (phase2plan.md 4.3): nested categories with their product counts and rules, reorder by
 * dragging a row (pointer) or with Move up / Move down / Move to… (keyboard and touch), add and edit a category in
 * a dialog (image, tax defaults, return window, Legal Metrology, second-hand, active) together with the product
 * details sellers fill in for it. Commission is read-only here: it changes in Commission with a second approver.
 */
import { ta } from "@toumun/i18n/admin";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDown,
  ArrowsOutCardinal,
  ArrowUp,
  CaretDown,
  CaretRight,
  DotsThree,
  DotsSixVertical,
  FolderSimplePlus,
  MagnifyingGlass,
  PencilSimple,
  Trash,
  Plus,
  TreeStructure,
  X,
} from "@phosphor-icons/react";
import {
  GST_RATES_BPS,
  type AdminAttribute,
  type AdminCategory,
  type CategoryInput,
} from "@toumun/contracts";
import { Button, cn, inputClass } from "@toumun/ui-web";
import { clientApi, errorMessage } from "@/lib/client-api";
import { money } from "@/lib/format";
import { FieldHint } from "./field-hint";
import { MediaFrame } from "./media-frame";
import { Popover } from "./popover";
import { toast } from "./toast";
import { ConfirmDialog } from "./confirm-dialog";
import { Chip, Empty } from "./ui";
import {
  attrTypeLabel,
  IconButton,
  FormDialog,
  FormSection,
  hintClass,
  ImagePicker,
  labelClass,
  LiveNote,
  pct,
  slugify,
  Toggle,
} from "./catalogue-ui";

/** Top level → children → grandchildren. */
const MAX_DEPTH = 2;

type Pos = "before" | "after" | "inside";
type Editing = { kind: "new"; parentId: string | null } | { kind: "edit"; id: string } | null;

const bySort = (a: AdminCategory, b: AdminCategory) =>
  a.sort - b.sort || a.name.localeCompare(b.name);

/** Lookups over the flat list the API returns. */
function useTree(cats: AdminCategory[]) {
  return useMemo(() => {
    const byId = new Map(cats.map((c) => [c.id, c]));
    const kids = new Map<string | null, AdminCategory[]>();
    for (const c of cats) {
      const k = c.parentId && byId.has(c.parentId) ? c.parentId : null;
      kids.set(k, [...(kids.get(k) ?? []), c]);
    }
    for (const list of kids.values()) list.sort(bySort);
    const childrenOf = (id: string | null) => kids.get(id) ?? [];
    const isInside = (id: string, ancestor: string): boolean => {
      let p = byId.get(id)?.parentId ?? null;
      while (p) {
        if (p === ancestor) return true;
        p = byId.get(p)?.parentId ?? null;
      }
      return false;
    };
    /** Levels below this category (0 = no children). */
    const height = (id: string): number =>
      Math.max(0, ...childrenOf(id).map((c) => 1 + height(c.id)));
    const path = (c: AdminCategory) => {
      const names: string[] = [];
      let p = c.parentId ? byId.get(c.parentId) : undefined;
      while (p) {
        names.unshift(p.name);
        p = p.parentId ? byId.get(p.parentId) : undefined;
      }
      return names;
    };
    /** Depth-first order, for the "Move to…" list. */
    const ordered: AdminCategory[] = [];
    const walk = (id: string | null) =>
      childrenOf(id).forEach((c) => {
        ordered.push(c);
        walk(c.id);
      });
    walk(null);
    const descendants = (id: string): AdminCategory[] =>
      childrenOf(id).flatMap((c) => [c, ...descendants(c.id)]);
    /** 0 = top level, worked out from the tree (the API's `depth` counts from 1). */
    const level = (c: AdminCategory) => {
      let n = 0;
      let p = c.parentId ? byId.get(c.parentId) : undefined;
      while (p) {
        n++;
        p = p.parentId ? byId.get(p.parentId) : undefined;
      }
      return n;
    };
    return { byId, childrenOf, isInside, height, path, ordered, descendants, level };
  }, [cats]);
}
type Tree = ReturnType<typeof useTree>;

/** Where a category can go: not inside itself, and the tree stays at most three levels deep. */
function canPlace(t: Tree, id: string, target: AdminCategory, pos: Pos) {
  if (target.id === id || t.isInside(target.id, id)) return false;
  const lvl = t.level(target);
  const depth = pos === "inside" ? lvl + 1 : lvl;
  return depth + t.height(id) <= MAX_DEPTH;
}

export function CategoryManager({
  initial,
  attributes,
}: {
  initial: AdminCategory[];
  attributes: AdminAttribute[];
}) {
  const router = useRouter();
  const [cats, setCats] = useState(initial);
  const [prev, setPrev] = useState(initial);
  if (prev !== initial) {
    setPrev(initial);
    setCats(initial);
  }
  const t = useTree(cats);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Editing>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; pos: Pos } | null>(null);
  const focusAfter = useRef<string | null>(null);

  // After a move the row may re-mount under its new parent: put keyboard focus back on it.
  useEffect(() => {
    const id = focusAfter.current;
    if (!id) return;
    focusAfter.current = null;
    document.querySelector<HTMLElement>(`[data-cat-focus="${id}"]`)?.focus();
  }, [cats]);

  const placeName = (parentId: string | null) =>
    parentId ? (t.byId.get(parentId)?.name ?? "") : ta("admin.cat.topLevel");

  async function move(id: string, parentId: string | null, index: number) {
    const c = t.byId.get(id);
    if (!c) return;
    setBusy(id);
    try {
      const next = await clientApi.admin.catalog.moveCategory({ id, parentId, index });
      focusAfter.current = id;
      setCats(next);
      if (parentId)
        setCollapsed((s) => (s.has(parentId) ? new Set([...s].filter((x) => x !== parentId)) : s));
      const moved = next.find((x) => x.id === id);
      const siblings = next
        .filter((x) => x.parentId === (moved?.parentId ?? parentId))
        .sort(bySort);
      const position = siblings.findIndex((x) => x.id === id) + 1;
      const text = ta("admin.cat.moved", {
        name: c.name,
        position: position || index + 1,
        place: placeName(moved?.parentId ?? parentId),
      });
      toast(text);
      router.refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  }

  function step(c: AdminCategory, d: -1 | 1) {
    const sibs = t.childrenOf(c.parentId).filter((x) => x.id !== c.id);
    const i = t.childrenOf(c.parentId).findIndex((x) => x.id === c.id);
    const index = Math.max(0, Math.min(sibs.length, i + d));
    void move(c.id, c.parentId, index);
  }

  function dropOn(target: AdminCategory, pos: Pos) {
    if (!drag) return;
    if (pos === "inside") {
      void move(drag, target.id, t.childrenOf(target.id).filter((x) => x.id !== drag).length);
      return;
    }
    const sibs = t.childrenOf(target.parentId).filter((x) => x.id !== drag);
    const i = sibs.findIndex((x) => x.id === target.id);
    void move(drag, target.parentId, pos === "before" ? i : i + 1);
  }

  const toggle = (id: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const parents = cats.filter((c) => t.childrenOf(c.id).length > 0);
  const allOpen = parents.every((c) => !collapsed.has(c.id));

  const query = q.trim().toLowerCase();
  const matches = query
    ? t.ordered.filter((c) => c.name.toLowerCase().includes(query) || c.slug.includes(query))
    : [];

  const rowProps = {
    t,
    busy,
    drag,
    drop,
    collapsed,
    onToggle: toggle,
    onEdit: (id: string) => setEditing({ kind: "edit", id }),
    onAddChild: (parentId: string) => setEditing({ kind: "new", parentId }),
    onStep: step,
    onMoveTo: (id: string) => setMoving(id),
    onDelete: (id: string) => setRemoving(id),
    onDragStart: (id: string) => setDrag(id),
    onDragEnd: () => {
      setDrag(null);
      setDrop(null);
    },
    onDragOver: (id: string, pos: Pos | null) =>
      setDrop((d) =>
        pos === null ? (d?.id === id ? null : d) : d?.id === id && d.pos === pos ? d : { id, pos },
      ),
    onDrop: (target: AdminCategory, pos: Pos) => {
      dropOn(target, pos);
      setDrag(null);
      setDrop(null);
    },
  };

  const editingCat = editing?.kind === "edit" ? t.byId.get(editing.id) : undefined;
  const movingCat = moving ? t.byId.get(moving) : undefined;
  const removingCat = removing ? t.byId.get(removing) : undefined;

  return (
    <section
      aria-labelledby="cat-tree-title"
      className="min-w-0 rounded-md border border-line bg-surface"
    >
      <header className="flex flex-col gap-3 border-b border-line px-4 py-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <h2 id="cat-tree-title" className="text-body font-semibold text-ink">
            {ta("admin.cat.tree.title", { count: cats.length })}
          </h2>
          <p className="text-caption text-ink-3">
            <span className="max-md:hidden">{ta("admin.cat.tree.hint")}</span>
            <span className="md:hidden">{ta("admin.cat.tree.hintTouch")}</span>
          </p>
        </div>
        <Button onClick={() => setEditing({ kind: "new", parentId: null })}>
          <Plus size={16} aria-hidden />
          {ta("admin.cat.add")}
        </Button>
      </header>

      {cats.length ? (
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <div role="search" className="sm:max-w-xs relative min-w-0 flex-1">
            <label htmlFor="cat-q" className="sr-only">
              {ta("admin.cat.find")}
            </label>
            <MagnifyingGlass
              size={16}
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-3"
            />
            <input
              id="cat-q"
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={ta("admin.cat.find")}
              autoComplete="off"
              className={cn(inputClass, "pl-9 text-body-sm")}
            />
          </div>
          {!query && parents.length ? (
            <Button
              variant="ghost"
              className="shrink-0 px-3 sm:ml-auto"
              onClick={() => setCollapsed(allOpen ? new Set(parents.map((c) => c.id)) : new Set())}
            >
              {allOpen ? ta("admin.cat.collapseAll") : ta("admin.cat.expandAll")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {cats.length === 0 ? (
        <Empty
          icon={<TreeStructure size={40} aria-hidden />}
          title={ta("admin.cat.empty.title")}
          body={ta("admin.cat.empty.body")}
        />
      ) : query ? (
        matches.length ? (
          <ul aria-label={ta("admin.cat.searchResults")} className="divide-y divide-line">
            {matches.map((c) => (
              <li key={c.id}>
                <CategoryLine c={c} depth={0} pathNames={t.path(c)} {...rowProps} flat />
              </li>
            ))}
          </ul>
        ) : (
          <Empty
            title={ta("admin.cat.noMatch", { q: q.trim() })}
            body={ta("admin.cat.noMatchBody")}
          />
        )
      ) : (
        <>
          <div
            aria-hidden="true"
            className="bg-head grid-cols-[minmax(0,1fr)_7.5rem_4.5rem_5.5rem_3.25rem] items-center border-b border-line px-4 text-caption font-medium text-ink-3 max-md:hidden md:grid"
          >
            <span className="flex h-10 items-center pl-14">{ta("admin.cat.col.category")}</span>
            <span className="text-right">{ta("admin.cat.col.products")}</span>
            <span className="text-right">{ta("admin.cat.col.gst")}</span>
            <span className="text-right">{ta("admin.cat.col.returns")}</span>
            <span />
          </div>
          <Branch parentId={null} depth={0} {...rowProps} />
        </>
      )}

      <CategoryEditor
        key={
          editing ? (editing.kind === "edit" ? editing.id : `new-${editing.parentId}`) : "closed"
        }
        editing={editing}
        cat={editingCat}
        t={t}
        attributes={attributes}
        onClose={() => setEditing(null)}
        onSaved={(saved, isNew) => {
          setCats((all) =>
            all.some((x) => x.id === saved.id)
              ? all.map((x) => (x.id === saved.id ? saved : x))
              : [...all, saved],
          );
          setEditing(null);
          toast(
            isNew
              ? ta("admin.cat.added", { name: saved.name })
              : ta("admin.cat.saved", { name: saved.name }),
          );
          router.refresh();
        }}
      />
      <MoveDialog
        key={moving ?? "move-closed"}
        cat={movingCat}
        t={t}
        onClose={() => setMoving(null)}
        onMove={async (parentId, index) => {
          if (!movingCat) return;
          setMoving(null);
          await move(movingCat.id, parentId, index);
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => {
          if (!o) setRemoving(null);
        }}
        title={ta("admin.cat.del.title", { name: removingCat?.name ?? "" })}
        body={ta("admin.cat.del.body")}
        confirmLabel={ta("admin.cat.del.confirm")}
        destructive
        irreversible
        done={ta("admin.cat.del.done", { name: removingCat?.name ?? "" })}
        onConfirm={async () => {
          if (!removingCat) return;
          const id = removingCat.id;
          await clientApi.admin.catalog.deleteCategory({ id });
          setCats((all) => all.filter((x) => x.id !== id));
        }}
      />
    </section>
  );
}

/* Tree rows ---------------------------------------------------------------------------------------------------- */

interface RowProps {
  t: Tree;
  busy: string | null;
  drag: string | null;
  drop: { id: string; pos: Pos } | null;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  onAddChild: (parentId: string) => void;
  onStep: (c: AdminCategory, d: -1 | 1) => void;
  onMoveTo: (id: string) => void;
  onDelete: (id: string) => void;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
  onDragOver: (id: string, pos: Pos | null) => void;
  onDrop: (target: AdminCategory, pos: Pos) => void;
}

function Branch({ parentId, depth, ...p }: RowProps & { parentId: string | null; depth: number }) {
  const list = p.t.childrenOf(parentId);
  if (!list.length) return null;
  return (
    <ul
      aria-label={
        parentId
          ? ta("admin.cat.subOf", { name: p.t.byId.get(parentId)?.name ?? "" })
          : ta("admin.cat.tree.label")
      }
      className={cn(depth === 0 && "divide-y divide-line")}
    >
      {list.map((c) => {
        const open = !p.collapsed.has(c.id);
        return (
          <li key={c.id} className={cn(depth > 0 && "border-t border-line/70")}>
            <CategoryLine c={c} depth={depth} {...p} />
            {open ? <Branch parentId={c.id} depth={depth + 1} {...p} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

function CategoryLine({
  c,
  depth,
  t,
  busy,
  drag,
  drop,
  collapsed,
  onToggle,
  onEdit,
  onAddChild,
  onStep,
  onMoveTo,
  onDelete,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
  flat = false,
  pathNames,
}: RowProps & { c: AdminCategory; depth: number; flat?: boolean; pathNames?: string[] }) {
  const kids = t.childrenOf(c.id);
  const sibs = t.childrenOf(c.parentId);
  const i = sibs.findIndex((x) => x.id === c.id);
  const open = !collapsed.has(c.id);
  const here = drop?.id === c.id ? drop.pos : null;
  const dragging = drag === c.id;
  const secondHand = c.isSecondHand || c.inheritedSecondHand;

  function posFor(e: DragEvent<HTMLDivElement>): Pos | null {
    if (!drag) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    const pos: Pos = y < 0.28 ? "before" : y > 0.72 ? "after" : "inside";
    if (canPlace(t, drag, c, pos)) return pos;
    // Too deep to go inside: fall back to the nearer edge.
    const edge: Pos = y < 0.5 ? "before" : "after";
    return canPlace(t, drag, c, edge) ? edge : null;
  }

  return (
    <div
      data-row
      onDragOver={
        flat
          ? undefined
          : (e) => {
              const pos = posFor(e);
              onDragOver(c.id, pos);
              if (pos) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
              }
            }
      }
      onDragLeave={
        flat
          ? undefined
          : (e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onDragOver(c.id, null);
            }
      }
      onDrop={
        flat
          ? undefined
          : (e) => {
              e.preventDefault();
              const pos = posFor(e);
              if (pos) onDrop(c, pos);
            }
      }
      className={cn(
        "relative grid min-h-16 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 transition-colors md:grid-cols-[minmax(0,1fr)_7.5rem_4.5rem_5.5rem_3.25rem] md:py-1.5",
        "hover:bg-row-hover",
        !c.isActive && "bg-sunken/40",
        dragging && "opacity-50",
        busy === c.id && "animate-pulse motion-reduce:animate-none",
        here === "inside" && "bg-navy-subtle ring-2 ring-navy ring-inset",
        here === "before" &&
          "before:absolute before:inset-x-2 before:-top-px before:z-10 before:h-0.5 before:rounded-full before:bg-navy",
        here === "after" &&
          "after:absolute after:inset-x-2 after:-bottom-px after:z-10 after:h-0.5 after:rounded-full after:bg-navy",
      )}
    >
      {/* Category: handle, expand, picture, name and flags. */}
      <div
        className="flex min-w-0 items-center gap-2 [--step:0.875rem] md:[--step:1.75rem]"
        style={{ paddingLeft: flat ? 0 : `calc(${depth} * var(--step))` }}
      >
        {flat ? null : (
          <span
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", c.id);
              const row = e.currentTarget.closest<HTMLElement>("[data-row]");
              if (row) e.dataTransfer.setDragImage(row, 24, 24);
              onDragStart(c.id);
            }}
            onDragEnd={onDragEnd}
            title={ta("admin.cat.dragHint")}
            aria-hidden="true"
            className="inline-flex h-10 w-5 shrink-0 cursor-grab items-center justify-center rounded-xs text-ink-3 hover:bg-sunken hover:text-ink active:cursor-grabbing max-md:hidden"
          >
            <DotsSixVertical size={18} weight="bold" />
          </span>
        )}
        {flat ? null : kids.length ? (
          <button
            type="button"
            onClick={() => onToggle(c.id)}
            aria-expanded={open}
            aria-label={
              open
                ? ta("admin.cat.collapse", { name: c.name })
                : ta("admin.cat.expand", { name: c.name, count: kids.length })
            }
            className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink md:size-9"
          >
            {open ? <CaretDown size={14} aria-hidden /> : <CaretRight size={14} aria-hidden />}
          </button>
        ) : (
          <span aria-hidden="true" className="-ml-1 w-8 shrink-0 md:w-9" />
        )}
        <MediaFrame
          src={c.imageKey}
          alt=""
          ratio="1/1"
          fit="cover"
          sizes="80px"
          className="w-9 shrink-0 md:w-10"
        />
        <div className="min-w-0 flex-1 py-1">
          {pathNames?.length ? (
            <p className="truncate text-caption text-ink-3">{pathNames.join(" › ")}</p>
          ) : null}
          <button
            type="button"
            data-cat-focus={c.id}
            onClick={() => onEdit(c.id)}
            className="max-w-full rounded-xs text-left text-body-sm font-medium break-words text-ink hover:text-navy hover:underline"
          >
            {c.name}
            <span className="sr-only">
              {", "}
              {ta("admin.cat.editHint")}
            </span>
          </button>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono max-w-full truncate text-caption text-ink-3">/{c.slug}</span>
            {!c.isActive ? <Chip tone="warning">{ta("admin.cat.flag.hidden")}</Chip> : null}
            {secondHand ? (
              <Chip tone="info">
                {c.isSecondHand
                  ? ta("admin.cat.flag.secondHand")
                  : ta("admin.cat.flag.secondHandInherited")}
              </Chip>
            ) : null}
            {c.requiresLegalMetrology ? <Chip>{ta("admin.cat.flag.legal")}</Chip> : null}
          </div>
          {/* Phones: the numbers under the name. */}
          <p className="num mt-1 text-caption text-ink-2 md:hidden">
            {ta("admin.cat.mobileFacts", {
              live: c.liveCount,
              count: c.productCount,
              gst: pct(c.defaultGstRateBps),
              returns: c.returnWindowDays
                ? ta("admin.cat.returnDays", { count: c.returnWindowDays })
                : ta("admin.cat.noReturns"),
            })}
          </p>
        </div>
      </div>
      <p className="num text-right text-body-sm text-ink max-md:hidden">
        <span className={c.liveCount ? "" : "text-ink-3"}>
          {c.liveCount.toLocaleString("en-IN")}
        </span>
        <span className="text-ink-3"> / {c.productCount.toLocaleString("en-IN")}</span>
        <span className="sr-only">
          {" "}
          {ta("admin.cat.countsSr", { live: c.liveCount, count: c.productCount })}
        </span>
      </p>
      <p className="num text-right text-body-sm text-ink-2 max-md:hidden">
        {pct(c.defaultGstRateBps)}
      </p>
      <p className="text-right text-body-sm whitespace-nowrap text-ink-2 max-md:hidden">
        {c.returnWindowDays ? (
          ta("admin.cat.returnDays", { count: c.returnWindowDays })
        ) : (
          <span className="text-ink-3">{ta("admin.cat.noReturns")}</span>
        )}
      </p>

      {/* Actions: the keyboard and touch alternative to dragging. */}
      <div className="flex justify-end">
        <Popover
          label={ta("admin.cat.actionsFor", { name: c.name })}
          trigger={<DotsThree size={20} weight="bold" aria-hidden />}
          triggerClassName="size-11 justify-center border-transparent bg-transparent px-0 hover:border-line"
          panelClassName="w-60"
        >
          {(close) => (
            <ul className="flex flex-col">
              <MenuItem
                icon={<PencilSimple size={16} aria-hidden />}
                label={ta("admin.cat.menu.edit")}
                onClick={() => {
                  close();
                  onEdit(c.id);
                }}
              />
              {t.level(c) < MAX_DEPTH ? (
                <MenuItem
                  icon={<FolderSimplePlus size={16} aria-hidden />}
                  label={ta("admin.cat.menu.addChild")}
                  onClick={() => {
                    close();
                    onAddChild(c.id);
                  }}
                />
              ) : null}
              <li aria-hidden="true" className="my-1 border-t border-line" />
              <MenuItem
                icon={<ArrowUp size={16} aria-hidden />}
                label={ta("admin.cat.menu.up")}
                disabled={i <= 0 || busy !== null}
                onClick={() => {
                  close();
                  onStep(c, -1);
                }}
              />
              <MenuItem
                icon={<ArrowDown size={16} aria-hidden />}
                label={ta("admin.cat.menu.down")}
                disabled={i === sibs.length - 1 || busy !== null}
                onClick={() => {
                  close();
                  onStep(c, 1);
                }}
              />
              <MenuItem
                icon={<ArrowsOutCardinal size={16} aria-hidden />}
                label={ta("admin.cat.menu.moveTo")}
                disabled={busy !== null}
                onClick={() => {
                  close();
                  onMoveTo(c.id);
                }}
              />
              <li aria-hidden="true" className="my-1 border-t border-line" />
              <MenuItem
                icon={<Trash size={16} aria-hidden />}
                label={ta("admin.cat.menu.delete")}
                hint={kids.length || c.productCount ? ta("admin.cat.menu.deleteHint") : undefined}
                danger
                disabled={busy !== null || kids.length > 0 || c.productCount > 0}
                onClick={() => {
                  close();
                  onDelete(c.id);
                }}
              />
            </ul>
          )}
        </Popover>
      </div>
    </div>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  disabled,
  hint,
  danger = false,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Why it can't be used right now (shown under a disabled item). */
  hint?: string;
  danger?: boolean;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          "flex min-h-11 w-full items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-left text-body-sm hover:bg-sunken disabled:cursor-not-allowed disabled:hover:bg-transparent",
          danger ? "text-danger" : "text-ink",
          !hint && "disabled:opacity-40",
        )}
      >
        <span
          className={cn(
            "self-start pt-0.5",
            danger ? "text-danger" : "text-ink-2",
            disabled && "opacity-50",
          )}
        >
          {icon}
        </span>
        <span className="min-w-0">
          <span className={cn("block", disabled && "opacity-60")}>{label}</span>
          {hint ? <span className="block text-caption text-ink-2">{hint}</span> : null}
        </span>
      </button>
    </li>
  );
}

/* Move to… ----------------------------------------------------------------------------------------------------- */

function MoveDialog({
  cat,
  t,
  onClose,
  onMove,
}: {
  cat: AdminCategory | undefined;
  t: Tree;
  onClose: () => void;
  onMove: (parentId: string | null, index: number) => Promise<void>;
}) {
  const [parent, setParent] = useState<string>(cat?.parentId ?? "");
  const siblings = cat ? t.childrenOf(parent || null).filter((x) => x.id !== cat.id) : [];
  const currentIndex =
    cat && (parent || null) === cat.parentId
      ? t.childrenOf(cat.parentId).findIndex((x) => x.id === cat.id)
      : siblings.length;
  const [index, setIndex] = useState<number>(Math.max(0, currentIndex));
  const [busy, setBusy] = useState(false);
  if (!cat) return null;

  const h = t.height(cat.id);
  const places = t.ordered.filter(
    (p) => p.id !== cat.id && !t.isInside(p.id, cat.id) && t.level(p) + 1 + h <= MAX_DEPTH,
  );

  return (
    <FormDialog
      open
      onClose={onClose}
      title={ta("admin.cat.move.title", { name: cat.name })}
      description={ta("admin.cat.move.body")}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onMove(parent || null, Math.min(index, siblings.length));
        setBusy(false);
      }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {ta("admin.common.cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {ta("admin.cat.move.submit")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div>
          <label htmlFor="move-parent" className={labelClass}>
            {ta("admin.cat.move.parent")}
          </label>
          <select
            id="move-parent"
            value={parent}
            onChange={(e) => {
              setParent(e.target.value);
              setIndex(t.childrenOf(e.target.value || null).filter((x) => x.id !== cat.id).length);
            }}
            className={cn(inputClass, "mt-1.5")}
          >
            <option value="">{ta("admin.cat.topLevel")}</option>
            {places.map((p) => (
              <option key={p.id} value={p.id}>
                {`${"\u2014 ".repeat(t.level(p))}${p.name}`}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="move-index" className={labelClass}>
            {ta("admin.cat.move.position")}
          </label>
          <select
            id="move-index"
            value={Math.min(index, siblings.length)}
            onChange={(e) => setIndex(Number(e.target.value))}
            className={cn(inputClass, "mt-1.5")}
          >
            <option value={0}>{ta("admin.cat.move.first")}</option>
            {siblings.map((s, n) => (
              <option key={s.id} value={n + 1}>
                {ta("admin.cat.move.after", { name: s.name })}
              </option>
            ))}
          </select>
          <p className={hintClass}>
            {ta("admin.cat.move.preview", {
              name: cat.name,
              place: parent ? (t.byId.get(parent)?.name ?? "") : ta("admin.cat.topLevel"),
              position: Math.min(index, siblings.length) + 1,
              count: siblings.length + 1,
            })}
          </p>
        </div>
      </div>
    </FormDialog>
  );
}

/* Add / edit --------------------------------------------------------------------------------------------------- */

type Form = {
  name: string;
  slug: string;
  imageKey: string | null;
  defaultHsn: string;
  defaultGstRateBps: number;
  returnWindowDays: string;
  requiresLegalMetrology: boolean;
  isSecondHand: boolean;
  isActive: boolean;
};
type Errors = Partial<Record<"name" | "slug" | "defaultHsn" | "returnWindowDays", string>>;

function validate(f: Form): Errors {
  const e: Errors = {};
  const name = f.name.trim();
  if (name.length < 2 || name.length > 60) e.name = ta("admin.cat.err.name");
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.slug.trim()) || f.slug.trim().length > 60)
    e.slug = ta("admin.cat.err.slug");
  if (!/^(\d{4}|\d{6}|\d{8})?$/.test(f.defaultHsn.trim())) e.defaultHsn = ta("admin.cat.err.hsn");
  const days = Number(f.returnWindowDays);
  if (f.returnWindowDays.trim() === "" || !Number.isInteger(days) || days < 0 || days > 30)
    e.returnWindowDays = ta("admin.cat.err.returns");
  return e;
}

function CategoryEditor({
  editing,
  cat,
  t,
  attributes,
  onClose,
  onSaved,
}: {
  editing: Editing;
  cat: AdminCategory | undefined;
  t: Tree;
  attributes: AdminAttribute[];
  onClose: () => void;
  onSaved: (c: AdminCategory, isNew: boolean) => void;
}) {
  const parentId = editing?.kind === "new" ? editing.parentId : (cat?.parentId ?? null);
  const parent = parentId ? t.byId.get(parentId) : undefined;
  const inherited = cat
    ? cat.inheritedSecondHand
    : Boolean(parent && (parent.isSecondHand || parent.inheritedSecondHand));
  const [f, setF] = useState<Form>(() => ({
    name: cat?.name ?? "",
    slug: cat?.slug ?? "",
    imageKey: cat?.imageKey ?? null,
    defaultHsn: cat?.defaultHsn ?? parent?.defaultHsn ?? "",
    defaultGstRateBps: cat?.defaultGstRateBps ?? parent?.defaultGstRateBps ?? 1800,
    returnWindowDays: String(cat?.returnWindowDays ?? parent?.returnWindowDays ?? 7),
    requiresLegalMetrology: cat?.requiresLegalMetrology ?? parent?.requiresLegalMetrology ?? false,
    isSecondHand: cat?.isSecondHand ?? false,
    isActive: cat?.isActive ?? true,
  }));
  const [slugTouched, setSlugTouched] = useState(Boolean(cat));
  const [items, setItems] = useState(cat?.attributes ?? []);
  const [errors, setErrors] = useState<Errors>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Once a new category is saved, a retry (e.g. its details failed) must edit it, not add it again.
  const [savedId, setSavedId] = useState<string | null>(cat?.id ?? null);
  if (!editing) return null;
  const isNew = editing.kind === "new";

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    const next = { ...f, [k]: v };
    if (k === "name" && !slugTouched) next.slug = slugify(String(v));
    setF(next);
    if (tried) setErrors(validate(next));
  };

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const errs = validate(f);
    setTried(true);
    setErrors(errs);
    const first = (["name", "slug", "defaultHsn", "returnWindowDays"] as const).find(
      (k) => errs[k],
    );
    if (first) {
      document.getElementById(`cat-${first}`)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const input: CategoryInput = {
      ...(savedId ? { id: savedId } : {}),
      parentId,
      name: f.name.trim(),
      slug: f.slug.trim(),
      imageKey: f.imageKey,
      defaultHsn: f.defaultHsn.trim() || null,
      defaultGstRateBps: f.defaultGstRateBps,
      returnWindowDays: Number(f.returnWindowDays),
      requiresLegalMetrology: f.requiresLegalMetrology,
      isSecondHand: inherited ? (cat?.isSecondHand ?? false) : f.isSecondHand,
      isActive: f.isActive,
    };
    try {
      let saved = await clientApi.admin.catalog.saveCategory(input);
      setSavedId(saved.id);
      const before = JSON.stringify(saved.attributes);
      if (JSON.stringify(items) !== before)
        saved = await clientApi.admin.catalog.setCategoryAttributes({
          categoryId: saved.id,
          items,
        });
      onSaved(saved, isNew);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const err = (k: keyof Errors) =>
    errors[k] ? (
      <FieldHint id={`cat-${k}-err`} tone="error">
        {errors[k]}
      </FieldHint>
    ) : null;
  const described = (k: keyof Errors, hint?: boolean) =>
    [errors[k] ? `cat-${k}-err` : null, hint ? `cat-${k}-hint` : null].filter(Boolean).join(" ") ||
    undefined;

  return (
    <FormDialog
      open
      size="lg"
      onClose={onClose}
      title={
        isNew
          ? parent
            ? ta("admin.cat.edit.newChildTitle", { parent: parent.name })
            : ta("admin.cat.edit.newTitle")
          : ta("admin.cat.edit.title", { name: cat?.name ?? "" })
      }
      description={
        parent
          ? ta("admin.cat.edit.inside", { path: [...t.path(parent), parent.name].join(" › ") })
          : ta("admin.cat.edit.topLevel")
      }
      onSubmit={save}
      error={error}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {ta("admin.common.cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {isNew ? ta("admin.cat.edit.create") : ta("admin.cat.edit.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-6">
        <FormSection title={ta("admin.cat.edit.basics")}>
          <div>
            <label htmlFor="cat-name" className={labelClass}>
              {ta("admin.cat.edit.name")}
            </label>
            <input
              id="cat-name"
              value={f.name}
              onChange={(e) => set("name", e.target.value)}
              maxLength={60}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={described("name")}
              className={cn(inputClass, "mt-1.5")}
            />
            {err("name")}
          </div>
          <div>
            <label htmlFor="cat-slug" className={labelClass}>
              {ta("admin.cat.edit.slug")}
            </label>
            <input
              id="cat-slug"
              value={f.slug}
              onChange={(e) => {
                setSlugTouched(true);
                set("slug", e.target.value.toLowerCase());
              }}
              maxLength={60}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors.slug ? true : undefined}
              aria-describedby={described("slug", true)}
              className={cn(inputClass, "font-mono mt-1.5 text-body-sm")}
            />
            {err("slug")}
            <p id="cat-slug-hint" className={hintClass}>
              {isNew ? ta("admin.cat.edit.slugHintNew") : ta("admin.cat.edit.slugHint")}
            </p>
          </div>
          <ImagePicker
            value={f.imageKey}
            onChange={(k) => set("imageKey", k)}
            label={ta("admin.cat.edit.image")}
            hint={ta("admin.cat.edit.imageHint")}
            alt={f.name || ta("admin.cat.edit.image")}
          />
        </FormSection>

        <FormSection
          title={ta("admin.cat.edit.taxTitle")}
          description={ta("admin.cat.edit.taxHint")}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="cat-defaultHsn" className={labelClass}>
                {ta("admin.cat.edit.hsn")}{" "}
                <span className="font-normal text-ink-3">{ta("admin.common.optional")}</span>
              </label>
              <input
                id="cat-defaultHsn"
                value={f.defaultHsn}
                onChange={(e) => set("defaultHsn", e.target.value.replace(/\D/g, "").slice(0, 8))}
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={errors.defaultHsn ? true : undefined}
                aria-describedby={described("defaultHsn", true)}
                className={cn(inputClass, "num mt-1.5")}
              />
              {err("defaultHsn")}
              <p id="cat-defaultHsn-hint" className={hintClass}>
                {ta("admin.cat.edit.hsnHint")}
              </p>
            </div>
            <div className="min-w-0">
              <label htmlFor="cat-gst" className={labelClass}>
                {ta("admin.cat.edit.gst")}
              </label>
              <select
                id="cat-gst"
                value={f.defaultGstRateBps}
                onChange={(e) => set("defaultGstRateBps", Number(e.target.value))}
                aria-describedby="cat-gst-hint"
                className={cn(inputClass, "mt-1.5")}
              >
                {GST_RATES_BPS.map((b) => (
                  <option key={b} value={b}>
                    {b === 0 ? ta("admin.cat.edit.gstZero") : pct(b)}
                  </option>
                ))}
              </select>
              <p id="cat-gst-hint" className={hintClass}>
                {ta("admin.cat.edit.gstHint")}
              </p>
            </div>
          </div>
          <div className="sm:max-w-[50%] sm:pr-2">
            <label htmlFor="cat-returnWindowDays" className={labelClass}>
              {ta("admin.cat.edit.returns")}
            </label>
            <div className="relative mt-1.5">
              <input
                id="cat-returnWindowDays"
                type="number"
                min={0}
                max={30}
                step={1}
                inputMode="numeric"
                value={f.returnWindowDays}
                onChange={(e) => set("returnWindowDays", e.target.value)}
                aria-invalid={errors.returnWindowDays ? true : undefined}
                aria-describedby={described("returnWindowDays", true)}
                className={cn(inputClass, "num pr-14")}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-body-sm text-ink-3"
              >
                {ta("admin.cat.edit.days")}
              </span>
            </div>
            {err("returnWindowDays")}
            <p id="cat-returnWindowDays-hint" className={hintClass}>
              {ta("admin.cat.edit.returnsHint")}
            </p>
          </div>
        </FormSection>

        <FormSection title={ta("admin.cat.edit.rulesTitle")}>
          <Toggle
            label={ta("admin.cat.edit.legal")}
            hint={ta("admin.cat.edit.legalHint")}
            checked={f.requiresLegalMetrology}
            onChange={(v) => set("requiresLegalMetrology", v)}
          />
          <Toggle
            label={ta("admin.cat.edit.secondHand")}
            hint={
              inherited
                ? ta("admin.cat.edit.secondHandInherited")
                : cat && cat.productCount > 0
                  ? `${ta("admin.cat.edit.secondHandHint")} ${ta("admin.cat.edit.secondHandLocked", { count: cat.productCount })}`
                  : ta("admin.cat.edit.secondHandHint")
            }
            checked={inherited || f.isSecondHand}
            disabled={inherited}
            onChange={(v) => set("isSecondHand", v)}
          />
          <Toggle
            label={ta("admin.cat.edit.active")}
            hint={ta("admin.cat.edit.activeHint")}
            checked={f.isActive}
            onChange={(v) => set("isActive", v)}
          />
        </FormSection>

        <FormSection title={ta("admin.cat.req.title")} description={ta("admin.cat.req.hint")}>
          <RequiredDetails items={items} onChange={setItems} attributes={attributes} />
        </FormSection>

        {cat ? (
          <FormSection title={ta("admin.cat.comm.title")}>
            <p className="text-body-sm text-ink">
              {cat.commission ? (
                <>
                  {ta("admin.cat.comm.rate", {
                    rate:
                      pct(cat.commission.percentBps) +
                      (cat.commission.fixedPaise ? ` + ${money(cat.commission.fixedPaise)}` : ""),
                  })}
                  {cat.commission.inherited ? (
                    <span className="text-ink-3"> {ta("admin.cat.comm.inherited")}</span>
                  ) : null}
                </>
              ) : (
                ta("admin.cat.comm.default")
              )}
            </p>
            <p className="-mt-2 text-caption text-ink-3">
              {ta("admin.cat.comm.hint")}{" "}
              <Link
                href={`/commission?category=${cat.id}`}
                className="font-medium text-navy underline-offset-2 hover:underline"
              >
                {ta("admin.cat.comm.link")}
              </Link>
            </p>
          </FormSection>
        ) : null}
      </div>
    </FormDialog>
  );
}

/* Required product details ------------------------------------------------------------------------------------- */

function RequiredDetails({
  items,
  onChange,
  attributes,
}: {
  items: { attributeId: string; required: boolean }[];
  onChange: (items: { attributeId: string; required: boolean }[]) => void;
  attributes: AdminAttribute[];
}) {
  const byId = new Map(attributes.map((a) => [a.id, a]));
  const unused = attributes.filter((a) => !items.some((x) => x.attributeId === a.id));
  const [pick, setPick] = useState("");
  const [note, setNote] = useState("");

  const swap = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    onChange(next);
    const a = byId.get(next[i + d]!.attributeId);
    setNote(ta("admin.cat.req.movedTo", { name: a?.name ?? "", position: i + d + 1 }));
  };

  return (
    <div className="flex flex-col gap-3">
      {items.length ? (
        <ol className="divide-y divide-line rounded-sm border border-line">
          {items.map((it, i) => {
            const a = byId.get(it.attributeId);
            const name = a?.name ?? ta("admin.cat.req.unknown");
            return (
              <li
                key={it.attributeId}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
              >
                <span className="num w-5 text-caption text-ink-3">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-sm font-medium text-ink">{name}</p>
                  <p className="truncate text-caption text-ink-3">
                    {a ? attrTypeLabel(a.type) : ""}
                    {a?.unit ? ` · ${a.unit}` : ""}
                    {a?.isVariantAxis ? ` · ${ta("admin.cat.attr.variantShort")}` : ""}
                  </p>
                </div>
                <label className="inline-flex h-11 cursor-pointer items-center gap-2 text-body-sm text-ink">
                  <input
                    type="checkbox"
                    checked={it.required}
                    onChange={(e) =>
                      onChange(
                        items.map((x, n) => (n === i ? { ...x, required: e.target.checked } : x)),
                      )
                    }
                    aria-label={`${ta("admin.cat.req.required")}: ${name}`}
                    className="size-[1.125rem] accent-navy"
                  />
                  {ta("admin.cat.req.required")}
                </label>
                <span className="flex">
                  <IconButton
                    label={ta("admin.cat.req.up", { name })}
                    disabled={i === 0}
                    onClick={() => swap(i, -1)}
                  >
                    <ArrowUp size={16} aria-hidden />
                  </IconButton>
                  <IconButton
                    label={ta("admin.cat.req.down", { name })}
                    disabled={i === items.length - 1}
                    onClick={() => swap(i, 1)}
                  >
                    <ArrowDown size={16} aria-hidden />
                  </IconButton>
                  <IconButton
                    label={ta("admin.cat.req.remove", { name })}
                    onClick={() => {
                      onChange(items.filter((_, n) => n !== i));
                      setNote(ta("admin.cat.req.removed", { name }));
                    }}
                  >
                    <X size={16} aria-hidden />
                  </IconButton>
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="rounded-sm border border-dashed border-line px-3 py-4 text-center text-body-sm text-ink-2">
          {attributes.length ? ta("admin.cat.req.none") : ta("admin.cat.req.noAttributes")}
        </p>
      )}
      {unused.length ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="req-add" className={labelClass}>
              {ta("admin.cat.req.add")}
            </label>
            <select
              id="req-add"
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className={cn(inputClass, "mt-1.5")}
            >
              <option value="">{ta("admin.cat.req.choose")}</option>
              {unused.map((a) => (
                <option key={a.id} value={a.id}>
                  {`${a.name} (${attrTypeLabel(a.type)})`}
                </option>
              ))}
            </select>
          </div>
          <Button
            variant="secondary"
            disabled={!pick}
            onClick={() => {
              const a = byId.get(pick);
              onChange([...items, { attributeId: pick, required: true }]);
              setPick("");
              if (a) setNote(ta("admin.cat.req.added", { name: a.name }));
            }}
          >
            <Plus size={16} aria-hidden />
            {ta("admin.cat.req.addButton")}
          </Button>
        </div>
      ) : null}
      <LiveNote text={note} />
    </div>
  );
}
