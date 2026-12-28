/**
 * Languages NEIKart knows about. English ships complete; Hindi is translated; Thadou, Paite and Hmar
 * are set up for community translators and stay out of the pickers until `ready` is true.
 */
export const LOCALES = [
  { code: "en", label: "English", english: "English", htmlLang: "en-IN", ready: true },
  { code: "hi", label: "हिन्दी", english: "Hindi", htmlLang: "hi-IN", ready: true },
  { code: "tcz", label: "Thadou", english: "Thadou-Kuki", htmlLang: "tcz", ready: false },
  { code: "pck", label: "Paite", english: "Paite", htmlLang: "pck", ready: false },
  { code: "hmr", label: "Hmar", english: "Hmar", htmlLang: "hmr", ready: false },
] as const;

export type Locale = (typeof LOCALES)[number]["code"];
export const DEFAULT_LOCALE: Locale = "en";

/** Cookie (web) and storage key (apps) for the chosen language. */
export const LOCALE_COOKIE = "nk_lang";
/** Cookie (web) and storage key (apps) for data saver: "1" on, "0" off, missing = follow the connection. */
export const DATA_SAVER_COOKIE = "nk_data_saver";

const CODES = new Set<string>(LOCALES.map((l) => l.code));

export const isLocale = (v: unknown): v is Locale => typeof v === "string" && CODES.has(v);

/** Languages to offer in a picker. */
export const pickerLocales = () => LOCALES.filter((l) => l.ready);

/**
 * A saved value or an Accept-Language header to a supported locale. Only ready languages are picked
 * from the browser; a saved choice of a not-yet-ready one is kept (its strings fall back to English).
 */
export function resolveLocale(saved?: string | null, acceptLanguage?: string | null): Locale {
  if (isLocale(saved)) return saved;
  for (const part of (acceptLanguage ?? "").split(",")) {
    const tag = part.split(";")[0]!.trim().toLowerCase();
    const base = tag.split("-")[0]!;
    const hit = LOCALES.find((l) => l.ready && (l.code === tag || l.code === base));
    if (hit) return hit.code;
  }
  return DEFAULT_LOCALE;
}

export const htmlLang = (locale: Locale): string =>
  LOCALES.find((l) => l.code === locale)?.htmlLang ?? "en-IN";
