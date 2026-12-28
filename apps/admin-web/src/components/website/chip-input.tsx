"use client";

/**
 * A list of short values typed one at a time (pincodes, locality names). Enter, comma or "Add" adds the
 * typed value; each value is a chip with its own Remove button; Backspace in an empty box removes the last.
 * Pasting "795128, 795006" adds both.
 */
import { ta } from "@toumun/i18n/admin";
import { useState } from "react";
import { X } from "@phosphor-icons/react";
import { cn, inputClass } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";

export function ChipInput({
  id,
  label,
  hint,
  values,
  onChange,
  max,
  validate,
  normalize = (v) => v.trim().replace(/\s+/g, " "),
  inputMode,
  placeholder,
  error,
}: {
  id: string;
  label: string;
  hint?: string;
  values: string[];
  onChange: (next: string[]) => void;
  max: number;
  /** Returns an error sentence for a value that can't be added. */
  validate?: (v: string) => string | null;
  normalize?: (v: string) => string;
  inputMode?: "numeric" | "text";
  placeholder?: string;
  error?: string | null;
}) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  function addMany(raw: string) {
    const parts = raw
      .split(/[,\n;]+/)
      .map(normalize)
      .filter(Boolean);
    if (!parts.length) return;
    const next = [...values];
    for (const v of parts) {
      if (next.length >= max) {
        setProblem(ta("admin.website.chipsMax", { max }));
        break;
      }
      const bad = validate?.(v);
      if (bad) {
        setProblem(bad);
        setText(v);
        onChange(next);
        return;
      }
      if (!next.some((x) => x.toLowerCase() === v.toLowerCase())) next.push(v);
    }
    onChange(next);
    setText("");
  }

  const shown = problem ?? error ?? null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {label}
      </label>
      {values.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {values.map((v) => (
            <li
              key={v}
              className="inline-flex h-8 max-w-full items-center gap-1 rounded-full bg-navy-subtle pr-0.5 pl-3 text-body-sm text-navy"
            >
              <span className="truncate">{v}</span>
              <button
                type="button"
                onClick={() => onChange(values.filter((x) => x !== v))}
                aria-label={ta("admin.website.chipsRemove", { value: v })}
                className="relative inline-flex size-7 shrink-0 items-center justify-center rounded-full before:absolute before:-inset-1.5 before:content-[''] hover:bg-navy/10"
              >
                <X size={14} weight="bold" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <input
          id={id}
          value={text}
          inputMode={inputMode}
          placeholder={placeholder}
          autoComplete="off"
          disabled={values.length >= max}
          aria-describedby={
            [hint ? `${id}-hint` : "", shown ? `${id}-err` : ""].filter(Boolean).join(" ") ||
            undefined
          }
          aria-invalid={shown ? true : undefined}
          onChange={(e) => {
            setProblem(null);
            const v = e.target.value;
            if (/[,;\n]/.test(v)) addMany(v);
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addMany(text);
            } else if (e.key === "Backspace" && !text && values.length) {
              onChange(values.slice(0, -1));
            }
          }}
          onBlur={() => {
            if (text.trim()) addMany(text);
          }}
          className={cn(inputClass, "min-w-0 flex-1")}
        />
        <button
          type="button"
          onClick={() => addMany(text)}
          disabled={!text.trim() || values.length >= max}
          className="inline-flex h-11 shrink-0 items-center rounded-sm border border-control px-4 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken disabled:cursor-not-allowed disabled:opacity-50"
        >
          {ta("admin.website.chipsAdd")}
          <span className="sr-only"> {label}</span>
        </button>
      </div>
      {hint ? (
        <FieldHint id={`${id}-hint`} className="mt-0">
          {hint}
        </FieldHint>
      ) : null}
      {shown ? (
        <FieldHint id={`${id}-err`} tone="error" className="mt-0">
          {shown}
        </FieldHint>
      ) : null}
    </div>
  );
}
