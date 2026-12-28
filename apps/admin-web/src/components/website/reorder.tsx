"use client";

/**
 * Ordered lists that staff rearrange: "Move up" / "Move down" buttons (keyboard and screen readers), plus a
 * drag handle for mouse and touch (pointer events, no library). Every move is announced in an aria-live region.
 *
 *   const { announce, Live } = useAnnouncer();
 *   const move = (from: number, to: number) => { setList(moveItem(list, from, to)); announce(…) };
 *   <ReorderButtons index={i} count={list.length} name={item.title} onMove={move} />
 *   <Live />
 */
import { ta } from "@toumun/i18n/admin";
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDown, ArrowUp, DotsSixVertical } from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length)
    return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/** A polite live region; `announce("…")` reads the text once. */
export function useAnnouncer() {
  const [text, setText] = useState("");
  const announce = useCallback((t: string) => {
    // Clear first so the same sentence twice is read twice.
    setText("");
    requestAnimationFrame(() => setText(t));
  }, []);
  const Live = useCallback(
    () => (
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {text}
      </p>
    ),
    [text],
  );
  return { announce, Live };
}

export const movedText = (name: string, to: number, count: number) =>
  ta("admin.website.moved", { name, position: to + 1, count });

const iconBtn =
  "inline-flex size-11 items-center justify-center rounded-sm text-ink-2 transition-colors hover:bg-sunken hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent";

/** Up / down buttons. After a move, focus stays on the same button of the moved item when the parent re-keys. */
export function ReorderButtons({
  index,
  count,
  name,
  onMove,
  disabled,
  className,
}: {
  index: number;
  count: number;
  name: string;
  onMove: (from: number, to: number, via: "up" | "down") => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex shrink-0", className)}>
      <button
        type="button"
        className={iconBtn}
        disabled={disabled || index === 0}
        aria-label={ta("admin.website.moveUpNamed", { name })}
        title={ta("admin.website.moveUp")}
        data-move="up"
        onClick={() => onMove(index, index - 1, "up")}
      >
        <ArrowUp size={18} aria-hidden />
      </button>
      <button
        type="button"
        className={iconBtn}
        disabled={disabled || index >= count - 1}
        aria-label={ta("admin.website.moveDownNamed", { name })}
        title={ta("admin.website.moveDown")}
        data-move="down"
        onClick={() => onMove(index, index + 1, "down")}
      >
        <ArrowDown size={18} aria-hidden />
      </button>
    </span>
  );
}

/**
 * Keeps keyboard focus on the moved item's button after a re-render: call `refocus(key, via)` right after a
 * move; items render `data-reorder-key={key}` on their row.
 */
export function useRefocus() {
  return useCallback((key: string, via: "up" | "down") => {
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-reorder-key="${CSS.escape(key)}"]`);
      const btn =
        row?.querySelector<HTMLButtonElement>(`button[data-move="${via}"]:not(:disabled)`) ??
        row?.querySelector<HTMLButtonElement>(`button[data-move]:not(:disabled)`);
      btn?.focus();
    });
  }, []);
}

/**
 * Drag-to-reorder for pointer users. Rows carry `data-reorder-key`; the handle calls `start(e, index)`.
 * While dragging, `dragIndex` / `overIndex` say where the item is and where it will land. Keyboard users use
 * the buttons instead (the handle is hidden from the accessibility tree).
 */
export function useDragReorder(onDrop: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const listRef = useRef<HTMLElement | null>(null);

  const start = useCallback(
    (e: ReactPointerEvent<HTMLElement>, index: number) => {
      if (e.button !== 0) return;
      const list = listRef.current;
      if (!list) return;
      e.preventDefault();
      const handle = e.currentTarget;
      handle.setPointerCapture(e.pointerId);
      // No text selection while dragging.
      const selectBefore = document.body.style.userSelect;
      document.body.style.userSelect = "none";
      const restore = () => {
        document.body.style.userSelect = selectBefore;
      };
      let over = index;
      setDrag({ from: index, over });
      const rows = () => [...list.querySelectorAll<HTMLElement>(":scope > [data-reorder-key]")];
      const move = (ev: PointerEvent) => {
        const items = rows();
        let target = items.length - 1;
        for (let i = 0; i < items.length; i++) {
          const r = items[i]!.getBoundingClientRect();
          if (ev.clientY < r.top + r.height / 2) {
            target = i;
            break;
          }
        }
        // Moving down: the item leaves its old place, so the slot below the hovered middle is one less.
        if (target > index) target = Math.max(index, target - 1);
        if (target !== over) {
          over = target;
          setDrag({ from: index, over });
        }
        // Scroll the page when dragging near the top or bottom edge.
        if (ev.clientY < 80) window.scrollBy(0, -12);
        else if (ev.clientY > window.innerHeight - 80) window.scrollBy(0, 12);
      };
      const end = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", cancel);
        restore();
        setDrag(null);
        if (over !== index) onDrop(index, over);
      };
      const cancel = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", cancel);
        restore();
        setDrag(null);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", cancel);
    },
    [onDrop],
  );

  /** Put on the list element: `<ol ref={drag.bindList}>`. */
  const setList = useCallback((el: HTMLElement | null) => {
    listRef.current = el;
  }, []);

  return { bindList: setList, start, dragIndex: drag?.from ?? null, overIndex: drag?.over ?? null };
}

/** The six-dot grip. Pointer only: hidden from screen readers, not focusable (the buttons do the same job). */
export function DragHandle({
  name,
  onPointerDown,
  disabled,
}: {
  name: string;
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  disabled?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      title={ta("admin.website.dragNamed", { name })}
      onPointerDown={disabled ? undefined : onPointerDown}
      className={cn(
        "inline-flex h-11 w-7 shrink-0 touch-none items-center justify-center rounded-sm text-ink-3",
        disabled
          ? "opacity-35"
          : "cursor-grab hover:bg-sunken hover:text-ink active:cursor-grabbing",
      )}
    >
      <DotsSixVertical size={20} weight="bold" />
    </span>
  );
}
