import { ago } from "@/lib/format";

/** `ago()` for the middle of a sentence: "saved just now", "updated yesterday" (dates keep their capitals). */
export function agoInline(iso: string) {
  const s = ago(iso);
  return /^\d/.test(s) || /^[A-Z][a-z]{2} /.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1);
}
