import { formatMessage, type Values } from "./format";
import { CATALOGUES, en } from "./index";
import { DEFAULT_LOCALE, type Locale } from "./locales";
import { customerApp } from "./messages/en-customer-app";
import { customerAppHi } from "./messages/hi-customer-app";
import { useLocale } from "./react";

/**
 * The customer app's catalogue: the shared customer keys (`en`) plus the app's own `app.*` copy. Kept out of
 * `en` so the website's browsers never download the app's text.
 */
export const appEn = { ...en, ...customerApp } as const;
export type AppMessageKey = keyof typeof appEn;
export type AppTranslate = (key: AppMessageKey, values?: Values) => string;

const APP_COPY: Partial<Record<Locale, Partial<Record<keyof typeof customerApp, string>>>> = { hi: customerAppHi };
const cache = new Map<Locale, AppTranslate>();

/** Translator for the app in one language; missing keys fall back to English, one by one. */
export function createAppTranslator(locale: Locale = DEFAULT_LOCALE): AppTranslate {
  const hit = cache.get(locale);
  if (hit) return hit;
  const messages: Partial<Record<AppMessageKey, string>> = { ...CATALOGUES[locale], ...APP_COPY[locale] };
  const t: AppTranslate = (key, values) => formatMessage(messages[key] ?? appEn[key], values, locale);
  cache.set(locale, t);
  return t;
}

/** The app's `t`, following the language chosen in the app (re-renders when it changes). */
export const useAppT = (): AppTranslate => createAppTranslator(useLocale());

/** App keys a language still needs (catalogue test, translators). */
export const appMissingKeys = (locale: Locale): (keyof typeof customerApp)[] =>
  (Object.keys(customerApp) as (keyof typeof customerApp)[]).filter((k) => !APP_COPY[locale]?.[k]);
