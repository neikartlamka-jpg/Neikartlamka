"use client";

/**
 * Pick shops by hand, in order (homepage "Trusted sellers"). Choose from the live shops (admin.marketingLookups
 * stores); the picked list can be reordered and trimmed. Values are seller ids.
 */
import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { Plus, X } from "@phosphor-icons/react";
import type { MarketingLookups } from "@toumun/contracts";
import { cn, inputClass } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { Monogram } from "@/components/ui";
import {
  DragHandle,
  moveItem,
  movedText,
  ReorderButtons,
  useAnnouncer,
  useDragReorder,
  useRefocus,
} from "./reorder";

type Store = MarketingLookups["stores"][number];
/** `id` is the seller id. */
export type PickedShop = { id: string; name: string; locality: string };

export function ShopPicker({
  id,
  stores,
  value,
  onChange,
  max,
}: {
  id: string;
  stores: Store[] | null;
  value: PickedShop[];
  onChange: (next: PickedShop[]) => void;
  max: number;
}) {
  const [choice, setChoice] = useState("");
  const { announce, Live } = useAnnouncer();
  const refocus = useRefocus();
  const picked = new Set(value.map((v) => v.id));
  const options = (stores ?? []).filter((s) => !picked.has(s.sellerId));
  const full = value.length >= max;

  const move = (from: number, to: number, via?: "up" | "down") => {
    const item = value[from];
    if (!item) return;
    onChange(moveItem(value, from, to));
    announce(movedText(item.name, to, value.length));
    if (via) refocus(item.id, via);
  };
  const {
    bindList,
    start: dragStart,
    dragIndex,
    overIndex,
  } = useDragReorder((from, to) => move(from, to));

  function add() {
    const s = (stores ?? []).find((x) => x.sellerId === choice);
    if (!s || full) return;
    onChange([...value, { id: s.sellerId, name: s.name, locality: s.locality }]);
    announce(ta("admin.website.picker.addedToast", { name: s.name }));
    setChoice("");
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <label htmlFor={`${id}-sel`} className="text-body-sm font-medium text-ink">
          {ta("admin.homepage.shopsLabel")}
        </label>
        <p className="num text-caption text-ink-3" aria-live="polite">
          {ta("admin.website.picker.picked", { count: value.length, max })}
        </p>
      </div>
      <div>
        <div className="flex gap-2">
          <select
            id={`${id}-sel`}
            value={choice}
            onChange={(e) => setChoice(e.target.value)}
            disabled={full || !stores}
            aria-describedby={`${id}-hint`}
            className={cn(inputClass, "min-w-0 flex-1")}
          >
            <option value="">
              {stores ? ta("admin.homepage.shopsChoose") : ta("admin.homepage.shopsUnavailable")}
            </option>
            {options.map((s) => (
              <option key={s.sellerId} value={s.sellerId}>
                {s.name} · {s.locality}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={add}
            disabled={!choice || full}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-sm border border-control px-4 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={16} weight="bold" aria-hidden />
            {ta("admin.website.picker.add")}
          </button>
        </div>
        <FieldHint id={`${id}-hint`}>
          {full ? ta("admin.website.picker.full", { max }) : ta("admin.homepage.shopsHint")}
        </FieldHint>
      </div>
      {value.length === 0 ? (
        <p className="rounded-sm border border-dashed border-control px-3 py-5 text-center text-body-sm text-ink-3">
          {ta("admin.homepage.shopsNone")}
        </p>
      ) : (
        <ol
          ref={bindList}
          className="flex flex-col divide-y divide-line rounded-sm border border-line"
        >
          {value.map((s, i) => (
            <li
              key={s.id}
              data-reorder-key={s.id}
              className={cn(
                "flex min-w-0 flex-wrap items-center gap-x-2 bg-surface py-1.5 pr-1 pl-1.5",
                dragIndex === i && "bg-navy-subtle/60",
                overIndex === i && dragIndex !== i && "shadow-[inset_0_2px_0_var(--color-navy)]",
              )}
            >
              <DragHandle name={s.name} onPointerDown={(e) => dragStart(e, i)} />
              <span
                className="num w-6 shrink-0 text-center text-caption font-semibold text-ink-3"
                aria-hidden="true"
              >
                {i + 1}
              </span>
              <Monogram name={s.name} />
              <div className="min-w-36 flex-1">
                <p className="truncate text-body-sm font-medium text-ink">{s.name}</p>
                <p className="truncate text-caption text-ink-3">{s.locality}</p>
              </div>
              <span className="ml-auto flex shrink-0">
                <ReorderButtons index={i} count={value.length} name={s.name} onMove={move} />
                <button
                  type="button"
                  onClick={() => {
                    onChange(value.filter((x) => x.id !== s.id));
                    announce(ta("admin.website.picker.removedToast", { name: s.name }));
                  }}
                  aria-label={ta("admin.website.removeNamed", { name: s.name })}
                  title={ta("admin.website.remove")}
                  className="inline-flex size-11 items-center justify-center rounded-sm text-ink-3 hover:bg-danger-subtle hover:text-danger"
                >
                  <X size={18} aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <Live />
    </div>
  );
}
