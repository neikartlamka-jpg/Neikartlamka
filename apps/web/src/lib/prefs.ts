import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import {
  DATA_SAVER_COOKIE,
  LOCALE_COOKIE,
  createTranslator,
  parseDataSaver,
  resolveLocale,
  type Locale,
} from "@toumun/i18n";

export type Prefs = {
  locale: Locale;
  /** On when chosen, or when not chosen and the browser asks to save data (Save-Data, 2G hints). */
  dataSaver: boolean;
  /** The person's own choice, or null while it follows the connection. */
  dataSaverChoice: boolean | null;
};

/** Language and data saver for this request: cookies first, then browser hints. */
export const getPrefs = cache(async (): Promise<Prefs> => {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  const locale = resolveLocale(jar.get(LOCALE_COOKIE)?.value, h.get("accept-language"));
  const dataSaverChoice = parseDataSaver(jar.get(DATA_SAVER_COOKIE)?.value);
  const hinted =
    h.get("save-data")?.toLowerCase() === "on" || /^(slow-2g|2g)$/.test(h.get("ect") ?? "");
  return { locale, dataSaver: dataSaverChoice ?? hinted, dataSaverChoice };
});

/** Translator for server components. */
export const getT = async () => createTranslator((await getPrefs()).locale);
