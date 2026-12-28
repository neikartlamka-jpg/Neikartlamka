import { Fragment, type ReactNode } from "react";
import type { MessageKey, Translate, Values } from "@toumun/i18n";

/**
 * Puts elements into a translated message. Placeholders the translator left unfilled (`t` keeps an unknown
 * `{name}` as written) become the matching node, so a language can move the bold part where it belongs:
 *   richText(t("web.search.didYouMean"), { word: <Link …>{w}</Link> })
 */
export function richText(message: string, parts: Record<string, ReactNode>): ReactNode {
  return message
    .split(/\{(\w+)\}/g)
    .map((s, i) => (i % 2 ? <Fragment key={i}>{s in parts ? parts[s] : `{${s}}`}</Fragment> : s));
}

/**
 * A translated sentence with elements inside it (a link, a bold amount): pass the elements as values and
 * they land where the message puts them, e.g. richMessage(t, "web.checkout.agreeTerms", { terms: <Link …/> }).
 * Plain strings and numbers are filled in as usual.
 */
export function richMessage(t: Translate, key: MessageKey, values: Record<string, ReactNode>): ReactNode[] {
  const plain: Values = {};
  for (const [name, v] of Object.entries(values))
    plain[name] = typeof v === "string" || typeof v === "number" ? v : `\uE000${name}\uE000`;
  return t(key, plain)
    .split(/\uE000(\w+)\uE000/)
    .map((part, i) => <Fragment key={i}>{i % 2 ? values[part] : part}</Fragment>);
}
