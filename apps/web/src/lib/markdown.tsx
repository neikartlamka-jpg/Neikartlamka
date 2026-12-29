import Link from "@/components/link";
import type { ReactNode } from "react";

/**
 * Small, safe Markdown renderer for our own policy pages: headings, paragraphs,
 * lists, **bold**, _italic_ and [links](/path). Builds React elements — never raw HTML.
 */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re =
    /\*\*(.+?)\*\*|_(.+?)_|\[(.+?)\]\((\/(?![/\\])[^)\s]*|https:\/\/[^)\s]+|mailto:[^)\s]+|tel:\+?\d+)\)/g;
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
      out.push(
        m[4].startsWith("/") ? (
          <Link
            key={k}
            href={m[4]}
            className="font-medium text-navy underline underline-offset-2 hover:no-underline"
          >
            {m[3]}
          </Link>
        ) : (
          <a
            key={k}
            href={m[4]}
            className="font-medium text-navy underline underline-offset-2 hover:no-underline"
            rel="noopener noreferrer"
          >
            {m[3]}
          </a>
        ),
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source }: { source: string }) {
  const blocks = source.replace(/\r\n/g, "\n").split(/\n{2,}/);
  return (
    <div className="flex flex-col gap-4">
      {blocks.map((block, b) => {
        const lines = block.split("\n").filter(Boolean);
        const first = lines[0] ?? "";
        if (lines.length === 1 && first.startsWith("### "))
          return (
            <h3 key={b} className="mt-4 text-h3 font-semibold text-ink">
              {inline(first.slice(4), `h${b}`)}
            </h3>
          );
        if (lines.length === 1 && first.startsWith("## "))
          return (
            <h2 key={b} className="mt-6 text-h2 font-semibold text-ink">
              {inline(first.slice(3), `h${b}`)}
            </h2>
          );
        if (lines.every((l) => /^[-*] /.test(l)))
          return (
            <ul key={b} className="list-disc space-y-1.5 pl-5 marker:text-ink-3">
              {lines.map((l, i) => (
                <li key={i}>{inline(l.slice(2), `l${b}-${i}`)}</li>
              ))}
            </ul>
          );
        if (lines.every((l) => /^\d+\. /.test(l)))
          return (
            <ol key={b} className="list-decimal space-y-1.5 pl-5 marker:text-ink-3">
              {lines.map((l, i) => (
                <li key={i}>{inline(l.replace(/^\d+\. /, ""), `o${b}-${i}`)}</li>
              ))}
            </ol>
          );
        // A heading followed by a list in the same block.
        if (/^#{2,3} /.test(first)) {
          return (
            <div key={b} className="flex flex-col gap-3">
              <Markdown source={first} />
              <Markdown source={lines.slice(1).join("\n")} />
            </div>
          );
        }
        return <p key={b}>{inline(lines.join(" "), `p${b}`)}</p>;
      })}
    </div>
  );
}
