import { createAppTranslator as createTranslator, type AppTranslate as Translate } from "@toumun/i18n/app";
import { prefs } from "./prefs";

/**
 * Translator for the language chosen right now, for code outside React (alerts, error helpers).
 * Components use `useAppT()` from @toumun/i18n/app instead so they re-render when the language changes.
 */
export const tNow = (): Translate => createTranslator(prefs.getState().locale);
