import type { ReactNode } from "react";
import { cn } from "@toumun/ui-web";

/**
 * The same small, safe Markdown the customer site uses for policy pages and help articles
 * (apps/web/src/lib/markdown.tsx): `## ` / `### ` headings, paragraphs, `- ` and `1. ` lists, **bold**, _italic_
 * and [links](…) to "/…" (the customer site), https:// or mailto: only. Builds React elements, never raw HTML,
 * so whatever staff type can't run as code. Anything else shows as plain text, as it will on the site.
 */
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const linkClass = "font-medium text-navy underline underline-offset-2 hover:no-underline";

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|_(.+?)_|\[(.+?)\]\((\/[^)\s]*|https:\/\/[^)\s]+|mailto:[^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${keyBase}-${i++}`;
    if (m[1])
      out.push(
        <strong key={k} className="font-semibold text-ink">
          {m[1]}
        </strong>,
      );
    else if (m[2]) out.push(<em key={k}>{m[2]}</em>);
    else if (m[3] && m[4]) {
      const href = m[4];
      // "//evil.example" is not a site path: the regex only allows one leading slash followed by a non-slash.
      const site = href.startsWith("/") && !href.startsWith("//");
      out.push(
        <a
          key={k}
          href={site ? `${SITE}${href}` : href}
          target={href.startsWith("mailto:") ? undefined : "_blank"}
          rel="noopener noreferrer"
          className={linkClass}
        >
          {m[3]}
        </a>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Blocks({ source, prefix }: { source: string; prefix: string }) {
  const blocks = source.replace(/\r\n/g, "\n").split(/\n{2,}/);
  return (
    <>
      {blocks.map((block, b) => {
        const key = `${prefix}${b}`;
        const lines = block.split("\n").filter((l) => l.trim());
        const first = lines[0] ?? "";
        if (!lines.length) return null;
        if (lines.length === 1 && first.startsWith("### "))
          return (
            <h3 key={key} className="mt-3 text-h3 font-semibold text-ink">
              {inline(first.slice(4), `h${key}`)}
            </h3>
          );
        if (lines.length === 1 && first.startsWith("## "))
          return (
            <h2 key={key} className="mt-4 text-h2 font-semibold text-ink">
              {inline(first.slice(3), `h${key}`)}
            </h2>
          );
        if (lines.every((l) => /^[-*] /.test(l)))
          return (
            <ul key={key} className="list-disc space-y-1.5 pl-5 marker:text-ink-3">
              {lines.map((l, i) => (
                <li key={i}>{inline(l.slice(2), `l${key}-${i}`)}</li>
              ))}
            </ul>
          );
        if (lines.every((l) => /^\d+\. /.test(l)))
          return (
            <ol key={key} className="list-decimal space-y-1.5 pl-5 marker:text-ink-3">
              {lines.map((l, i) => (
                <li key={i}>{inline(l.replace(/^\d+\. /, ""), `o${key}-${i}`)}</li>
              ))}
            </ol>
          );
        // A heading followed by more lines in the same block.
        if (/^#{2,3} /.test(first))
          return (
            <div key={key} className="flex flex-col gap-3">
              <Blocks source={first} prefix={`${key}a`} />
              <Blocks source={lines.slice(1).join("\n")} prefix={`${key}b`} />
            </div>
          );
        return <p key={key}>{inline(lines.join(" "), `p${key}`)}</p>;
      })}
    </>
  );
}

/** Rendered Markdown with the site's reading styles (long words and links wrap; nothing overflows). */
export function Markdown({ source, className }: { source: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 text-body [overflow-wrap:anywhere] break-words text-ink-2",
        className,
      )}
    >
      <Blocks source={source} prefix="" />
    </div>
  );
}
