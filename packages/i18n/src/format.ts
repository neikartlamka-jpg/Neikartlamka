/**
 * A small ICU MessageFormat subset, enough for UI chrome without a runtime dependency:
 * `{name}` placeholders and `{n, plural, =0 {…} one {…} other {…}}` with `#` for the number.
 * Unknown placeholders are left as written so a missing value is visible, not silently blank.
 */
export type Values = Record<string, string | number>;

export function formatMessage(message: string, values: Values = {}, locale = "en"): string {
  let out = "";
  let i = 0;
  while (i < message.length) {
    const ch = message[i]!;
    if (ch !== "{") {
      out += ch;
      i++;
      continue;
    }
    const end = matchingBrace(message, i);
    if (end < 0) {
      out += message.slice(i);
      break;
    }
    out += formatArgument(message.slice(i + 1, end), values, locale);
    i = end + 1;
  }
  return out;
}

function matchingBrace(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

function formatArgument(body: string, values: Values, locale: string): string {
  const parts = body.split(",");
  const name = parts[0]!.trim();
  if (parts.length === 1) return name in values ? String(values[name]) : `{${name}}`;
  const kind = parts[1]!.trim();
  if (kind !== "plural") return `{${body}}`;
  const n = Number(values[name] ?? 0);
  const options = pluralOptions(parts.slice(2).join(","));
  const exact = options.get(`=${n}`);
  const category = new Intl.PluralRules(locale).select(n);
  const chosen = exact ?? options.get(category) ?? options.get("other") ?? "";
  const num = new Intl.NumberFormat(locale === "en" ? "en-IN" : locale).format(n);
  return formatMessage(chosen.replace(/#/g, num), values, locale);
}

function pluralOptions(src: string): Map<string, string> {
  const map = new Map<string, string>();
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf("{", i);
    if (open < 0) break;
    const key = src.slice(i, open).trim();
    const close = matchingBrace(src, open);
    if (close < 0) break;
    map.set(key, src.slice(open + 1, close));
    i = close + 1;
  }
  return map;
}
