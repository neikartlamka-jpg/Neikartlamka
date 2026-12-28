"use client";

/**
 * Markdown editor for policy pages and help articles: a plain textarea, a small toolbar that inserts Markdown
 * (headings, bold, italic, lists, links), and a live preview drawn by the same safe renderer the site uses.
 * In a narrow box (phones, tablets) Write and Preview are tabs; from 48rem of width they sit side by side.
 *
 *   <MarkdownEditor id="body" label="Page text" value={body} onChange={setBody} maxLength={100000} />
 */
import { ta } from "@toumun/i18n/admin";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  LinkSimple,
  ListBullets,
  ListNumbers,
  TextB,
  TextHThree,
  TextHTwo,
  TextItalic,
} from "@phosphor-icons/react";
import { cn } from "@toumun/ui-web";
import { FieldHint } from "@/components/field-hint";
import { Markdown } from "./markdown";

type Tool = "h2" | "h3" | "bold" | "italic" | "ul" | "ol" | "link";

interface Edit {
  value: string;
  start: number;
  end: number;
}

/** Wraps the selection (or a sample word, selected so typing replaces it). */
function wrap(v: string, s: number, e: number, mark: string, sample: string): Edit {
  const picked = v.slice(s, e) || sample;
  const value = `${v.slice(0, s)}${mark}${picked}${mark}${v.slice(e)}`;
  return { value, start: s + mark.length, end: s + mark.length + picked.length };
}

/** Turns the selected lines into a heading or list, as its own block (blank lines around it). */
function block(v: string, s: number, e: number, tool: "h2" | "h3" | "ul" | "ol"): Edit {
  const lineStart = v.lastIndexOf("\n", s - 1) + 1;
  // A heading is one line: the one the cursor is on. Lists take every selected line.
  const heading = tool === "h2" || tool === "h3";
  const nl = v.indexOf("\n", heading ? s : Math.max(s, e - 1));
  const lineEnd = nl === -1 ? v.length : nl;
  const lines = v.slice(lineStart, lineEnd).split("\n");
  const clean = (l: string) => l.replace(/^(#{1,6} |[-*] |\d+\. )/, "");
  let body: string;
  if (heading) {
    const text = clean(lines.join(" ").trim()) || ta("admin.website.md.sampleHeading");
    body = `${tool === "h2" ? "##" : "###"} ${text}`;
  } else {
    const items = lines.some((l) => l.trim())
      ? lines.filter((l) => l.trim())
      : [ta("admin.website.md.sampleItem")];
    body = items
      .map((l, i) => `${tool === "ul" ? "-" : `${i + 1}.`} ${clean(l.trim())}`)
      .join("\n");
  }
  const before = v.slice(0, lineStart);
  const after = v.slice(lineEnd);
  const lead =
    before === "" || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trail =
    after === "" || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  const value = `${before}${lead}${body}${trail}${after}`;
  const start = before.length + lead.length;
  return { value, start, end: start + body.length };
}

function link(v: string, s: number, e: number): Edit {
  const text = v.slice(s, e) || ta("admin.website.md.sampleLink");
  const url = "https://";
  const value = `${v.slice(0, s)}[${text}](${url})${v.slice(e)}`;
  // Select the address so it can be typed straight away.
  const at = s + text.length + 3;
  return { value, start: at, end: at + url.length };
}

const TOOLS: { tool: Tool; icon: ReactNode; label: () => string; keys?: string }[] = [
  {
    tool: "h2",
    icon: <TextHTwo size={18} aria-hidden />,
    label: () => ta("admin.website.md.heading"),
  },
  {
    tool: "h3",
    icon: <TextHThree size={18} aria-hidden />,
    label: () => ta("admin.website.md.subheading"),
  },
  {
    tool: "bold",
    icon: <TextB size={18} weight="bold" aria-hidden />,
    label: () => ta("admin.website.md.bold"),
    keys: "Control+B",
  },
  {
    tool: "italic",
    icon: <TextItalic size={18} aria-hidden />,
    label: () => ta("admin.website.md.italic"),
    keys: "Control+I",
  },
  {
    tool: "ul",
    icon: <ListBullets size={18} aria-hidden />,
    label: () => ta("admin.website.md.bulleted"),
  },
  {
    tool: "ol",
    icon: <ListNumbers size={18} aria-hidden />,
    label: () => ta("admin.website.md.numbered"),
  },
  {
    tool: "link",
    icon: <LinkSimple size={18} aria-hidden />,
    label: () => ta("admin.website.md.link"),
  },
];

export function MarkdownEditor({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  maxLength,
  minLength,
  rows = 18,
  readOnly = false,
}: {
  id: string;
  label: ReactNode;
  value: string;
  onChange: (next: string) => void;
  hint?: ReactNode;
  error?: string | null;
  maxLength: number;
  minLength?: number;
  rows?: number;
  readOnly?: boolean;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<"write" | "preview">("write");

  function apply(tool: Tool) {
    const t = area.current;
    if (!t || readOnly) return;
    const s = t.selectionStart;
    const e = t.selectionEnd;
    const next =
      tool === "bold"
        ? wrap(value, s, e, "**", ta("admin.website.md.sampleBold"))
        : tool === "italic"
          ? wrap(value, s, e, "_", ta("admin.website.md.sampleItalic"))
          : tool === "link"
            ? link(value, s, e)
            : block(value, s, e, tool);
    if (next.value.length > maxLength) return;
    onChange(next.value);
    requestAnimationFrame(() => {
      t.focus();
      t.setSelectionRange(next.start, next.end);
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const k = e.key.toLowerCase();
    const tool: Tool | null = k === "b" ? "bold" : k === "i" ? "italic" : null;
    if (!tool) return;
    e.preventDefault();
    apply(tool);
  }

  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null, `${id}-count`]
    .filter(Boolean)
    .join(" ");
  const tabBtn = (t: "write" | "preview", text: string) => (
    <button
      type="button"
      role="tab"
      id={`${id}-tab-${t}`}
      aria-selected={tab === t}
      aria-controls={`${id}-panel-${t}`}
      tabIndex={tab === t ? 0 : -1}
      onClick={() => setTab(t)}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const other = t === "write" ? "preview" : "write";
          setTab(other);
          document.getElementById(`${id}-tab-${other}`)?.focus();
        }
      }}
      className={cn(
        "relative inline-flex h-11 items-center px-3 text-body-sm",
        tab === t
          ? "font-semibold text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-navy"
          : "text-ink-2 hover:text-ink",
      )}
    >
      {text}
    </button>
  );

  return (
    <div className="@container flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-body-sm font-medium text-ink">
        {label}
      </label>
      {hint ? (
        <FieldHint id={`${id}-hint`} className="mt-0">
          {hint}
        </FieldHint>
      ) : null}

      {/* Narrow box: Write / Preview tabs. */}
      <div
        role="tablist"
        aria-label={ta("admin.website.md.view")}
        className="@3xl:hidden flex border-b border-line"
      >
        {tabBtn("write", ta("admin.website.md.write"))}
        {tabBtn("preview", ta("admin.website.md.preview"))}
      </div>

      <div className="@3xl:grid-cols-2 grid min-w-0 gap-4">
        <div
          id={`${id}-panel-write`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-write`}
          className={cn("min-w-0 flex-col", tab === "write" ? "flex" : "@3xl:flex hidden")}
        >
          <div
            role="toolbar"
            aria-label={ta("admin.website.md.toolbar")}
            aria-controls={id}
            className="bg-head flex flex-wrap items-center rounded-t-sm border border-b-0 border-control px-0.5 py-0.5"
          >
            {TOOLS.map((t) => (
              <button
                key={t.tool}
                type="button"
                disabled={readOnly}
                onClick={() => apply(t.tool)}
                aria-label={t.label()}
                aria-keyshortcuts={t.keys}
                title={t.keys ? `${t.label()} (${t.keys.replace("Control", "Ctrl")})` : t.label()}
                className="inline-flex h-11 w-10 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink disabled:opacity-40"
              >
                {t.icon}
              </button>
            ))}
          </div>
          <textarea
            ref={area}
            id={id}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            rows={rows}
            maxLength={maxLength}
            readOnly={readOnly}
            spellCheck
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className="font-mono leading-relaxed min-h-72 w-full resize-y rounded-b-sm border border-control bg-surface px-3 py-2.5 text-body-sm text-ink hover:border-ink aria-invalid:border-danger"
          />
          <p id={`${id}-count`} className="num mt-1 text-right text-caption text-ink-3">
            {ta("admin.website.characters", {
              count: value.length.toLocaleString("en-IN"),
              max: maxLength.toLocaleString("en-IN"),
            })}
            {minLength && value.trim().length < minLength
              ? ` · ${ta("admin.website.md.min", { min: minLength })}`
              : ""}
          </p>
        </div>

        <div
          id={`${id}-panel-preview`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-preview`}
          className={cn("min-w-0 flex-col", tab === "preview" ? "flex" : "@3xl:flex hidden")}
        >
          <p className="@3xl:flex hidden h-[2.875rem] items-center text-caption font-medium text-ink-3">
            {ta("admin.website.md.previewHeading")}
          </p>
          <div
            role="region"
            aria-label={ta("admin.website.md.previewHeading")}
            // Scrolls when the text is long: focusable so keyboard users can scroll it (WCAG 2.1.1).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="@3xl:flex-1 max-h-[42rem] min-h-72 overflow-y-auto rounded-sm border border-line bg-canvas px-4 py-3"
          >
            {value.trim() ? (
              <Markdown source={value} />
            ) : (
              <p className="text-body-sm text-ink-3">{ta("admin.website.md.previewEmpty")}</p>
            )}
          </div>
        </div>
      </div>
      {error ? (
        <FieldHint id={`${id}-error`} tone="error" className="mt-0">
          {error}
        </FieldHint>
      ) : null}
    </div>
  );
}
