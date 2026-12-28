import { formatMessage, type Values } from "./format";
import { DEFAULT_LOCALE, type Locale } from "./locales";
import { en, type Catalogue, type MessageKey } from "./messages/en";
import { hi } from "./messages/hi";
import { hmr } from "./messages/hmr";
import { pck } from "./messages/pck";
import { tcz } from "./messages/tcz";

export * from "./locales";
export * from "./data-saver";
export * from "./store";
export { formatMessage, type Values } from "./format";
export { en, type Catalogue, type MessageKey };

export const CATALOGUES: Record<Locale, Catalogue> = { en, hi, tcz, pck, hmr };

export type Translate = (key: MessageKey, values?: Values) => string;

const cache = new Map<Locale, Translate>();

/** A translator for one language. Keys missing from that language fall back to English, one by one. */
export function createTranslator(locale: Locale = DEFAULT_LOCALE): Translate {
  const hit = cache.get(locale);
  if (hit) return hit;
  const t = translatorFor(locale, CATALOGUES[locale] ?? {});
  cache.set(locale, t);
  return t;
}

/**
 * The same translator from a catalogue the caller already has (the web passes the visitor's language to
 * the browser this way, so pages don't ship every catalogue). Missing keys fall back to English.
 */
export function translatorFor(locale: Locale, messages: Partial<Catalogue>): Translate {
  return (key, values) => formatMessage(messages[key] ?? en[key], values, locale);
}

/** Keys a language still needs (for translators and the catalogue test). */
export const missingKeys = (locale: Locale): MessageKey[] =>
  (Object.keys(en) as MessageKey[]).filter((k) => !CATALOGUES[locale][k]);

/**
 * Customer-facing label for an order status. English keeps the server's own wording (it can say more
 * than the code, e.g. per-shop detail); other languages use the catalogue, and fall back to the
 * server's label for a code the catalogue doesn't know.
 */
export function orderStatusLabel(locale: Locale, status: string, serverLabel: string): string {
  if (locale === DEFAULT_LOCALE) return serverLabel;
  const key = `orderStatus.${status}` as MessageKey;
  return key in en ? createTranslator(locale)(key) : serverLabel;
}
