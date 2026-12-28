/**
 * Cleans Markdown written in the admin panel (policy pages, help articles) before it is stored. The websites and apps
 * render Markdown as React elements only (apps/web/src/lib/markdown.tsx), never as HTML, so this is a second wall:
 * raw HTML tags and comments are removed, and links are kept only when they point inside the site (/…), to https or
 * to mailto. Anything else becomes plain text. Control characters (except tab and newline) are dropped.
 */

// "/\evil.com" is read by browsers as "//evil.com" (another site), so a backslash after the first slash is refused too.
const SAFE_HREF = /^(\/(?![/\\])[^\s)\\]*|https:\/\/[^\s)\\]+|mailto:[^\s)]+)$/i;

// A link or image target may hold one level of brackets ("javascript:alert(1)" is one target, not "javascript:alert(1").
const TARGET = String.raw`((?:[^()]|\([^()]*\))*)`;
const IMAGE = new RegExp(String.raw`!\[([^\]]*)\]\(` + TARGET + String.raw`\)`, "g");
const LINK = new RegExp(String.raw`\[([^\]]+)\]\(` + TARGET + String.raw`\)`, "g");

/** One cleaning pass: comments and tags, then images, then links. */
function cleanOnce(s: string): string {
  // HTML comments and tags (including <script>…</script> bodies and <style>…</style>).
  s = s.replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<(script|style|iframe|object|embed|template)\b[\s\S]*?<\/\1\s*>/gi, "");
  s = s.replace(/<\/?[a-z][a-z0-9-]*\b[^>]*>/gi, "");
  // Images are not part of our Markdown subset: keep their text.
  s = s.replace(IMAGE, "$1");
  // Links: keep safe targets, otherwise keep only the words.
  return s.replace(LINK, (_m, text: string, href: string) => (SAFE_HREF.test(href.trim()) ? `[${text}](${href.trim()})` : text));
}

export function cleanMarkdown(input: string): string {
  let s = input.replace(/\r\n?/g, "\n");
  // eslint-disable-next-line no-control-regex
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  // Repeat until nothing changes: removing one piece must not join the pieces around it into a new tag or link
  // ("<<b>b>" → "<b>", "[[x](q)](//evil.com)" → "[x](//evil.com)"). Each pass only shortens the text, so this ends.
  let stable = false;
  for (let i = 0; i < 20 && !stable; i++) {
    const next = cleanOnce(s);
    stable = next === s;
    s = next;
  }
  // Pathological nesting that is still changing: drop the markup characters altogether.
  if (!stable) s = s.replace(/[<>[\]()]/g, "");
  // Autolinks such as <javascript:…> were removed with the tags; bare "javascript:" words stay as harmless text.
  return s.replace(/\n{3,}/g, "\n\n").trim();
}

/** The first sentence (plain text, at most `max` characters) for list excerpts. */
export function excerptOf(md: string, max = 160): string {
  const text = md
    .replace(/^#+\s.*$/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = /^(.+?[.!?])(\s|$)/.exec(text)?.[1] ?? text;
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}
