import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Test-only scanner (audit-action-labels.test.ts): every audit action code written by apps/api/src, so the audit viewer's
 * labels can't fall behind. Finds the `action` of `audit(…)` calls, codes in `insert into audit_logs` statements and
 * codes passed to helpers that take an `action: string` parameter. Template literals come back as patterns with
 * `*` for each `${…}` part (e.g. `refund.*`).
 */
const CODE = /^(?:[a-z][a-z0-9_]*|\*)(?:\.[a-z0-9_*]+)+$/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "node_modules" ? [] : files(p);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [p] : [];
  });
}

/** The text between the parenthesis at `open` and its partner. */
function balanced(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}

/** String and template literals in a piece of code; templates become `a.*.b` patterns. */
function literals(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`/g)) {
    const raw = m[1] ?? m[2] ?? (m[3] ?? "").replace(/\$\{[^}]*\}/g, "*");
    if (CODE.test(raw)) out.push(raw);
  }
  return out;
}

/** The value of the `action` property inside an object literal's text (up to the next top-level comma). */
function actionValue(args: string): string | null {
  const m = /\baction\s*:/.exec(args);
  if (!m) return null;
  let depth = 0;
  for (let i = m.index + m[0].length; i < args.length; i++) {
    const ch = args[i];
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") {
      if (depth === 0) return args.slice(m.index + m[0].length, i);
      depth--;
    } else if (ch === "," && depth === 0) return args.slice(m.index + m[0].length, i);
  }
  return args.slice(m.index + m[0].length);
}

export function auditActionCodes(apiSrc: string): { code: string; file: string }[] {
  const found: { code: string; file: string }[] = [];
  const all = files(apiSrc).map((f) => ({ f, src: readFileSync(f, "utf8") }));
  // Helpers that forward an `action: string` parameter to audit().
  const helpers = new Set<string>();
  for (const { src } of all)
    for (const m of src.matchAll(/function\s+(\w+)\s*\(([^)]*)\)/g))
      if (/\baction\s*:\s*string\b/.test(m[2] ?? "") && m[1] !== "audit") helpers.add(m[1]!);
  for (const { f, src } of all) {
    const file = f.slice(apiSrc.length + 1);
    for (const m of src.matchAll(/\baudit\s*\(/g)) {
      if (/function\s+$/.test(src.slice(Math.max(0, m.index - 10), m.index))) continue;
      const value = actionValue(balanced(src, m.index + m[0].length - 1));
      if (value) for (const code of literals(value)) found.push({ code, file });
    }
    for (const m of src.matchAll(/insert into audit_logs/gi)) {
      // The statement's own text (it may hold nested templates, so a fixed window up to the end of the call).
      const stmt = src.slice(m.index, m.index + 600);
      for (const q of stmt.matchAll(/"([^"\n]*)"/g))
        if (CODE.test(q[1]!)) found.push({ code: q[1]!, file });
    }
    for (const name of helpers)
      for (const m of src.matchAll(new RegExp(`(?<!function\\s)\\b${name}\\s*\\(`, "g")))
        for (const code of literals(balanced(src, m.index + m[0].length - 1)))
          found.push({ code, file });
  }
  return found;
}
