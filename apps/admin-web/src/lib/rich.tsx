import { Fragment, type ReactNode } from "react";

/**
 * Put elements (links, bold numbers) into a translated sentence: `rich(ta("admin.x"), { terms: <a>…</a> })`
 * for a message like "I agree to the {terms}." `ta` leaves placeholders it has no value for as written, and
 * this swaps them for the given nodes, so the word order stays in the catalogue.
 */
export function rich(text: string, slots: Record<string, ReactNode>): ReactNode {
  return text.split(/(\{\w+\})/).map((part, i) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={i}>{name && name in slots ? slots[name] : part}</Fragment>;
  });
}
