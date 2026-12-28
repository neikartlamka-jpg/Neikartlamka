import { parseDataSaver } from "./data-saver";
import { DATA_SAVER_COOKIE, LOCALE_COOKIE, resolveLocale, type Locale } from "./locales";

/** The bits of AsyncStorage (or localStorage) the store needs. */
export type KeyValueStorage = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export type PrefsState = {
  /** False until the saved values have been read. */
  ready: boolean;
  locale: Locale;
  /** The person's own data-saver choice, or null to follow the connection. */
  dataSaverChoice: boolean | null;
  /** The connection looks slow or metered-for-saving (NetInfo / Save-Data). */
  slowNetwork: boolean;
};

export type PrefsStore = ReturnType<typeof createPrefsStore>;

export const dataSaverOn = (s: PrefsState): boolean => s.dataSaverChoice ?? s.slowNetwork;

/**
 * Language and data-saver preferences for the Expo apps (same keys as the website's cookies).
 * Plain store with subscribe/getState so non-React code (image URL helpers) can read it too.
 */
export function createPrefsStore(storage: KeyValueStorage, deviceLocale?: string | null) {
  let state: PrefsState = {
    ready: false,
    locale: resolveLocale(null, deviceLocale),
    dataSaverChoice: null,
    slowNetwork: false,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PrefsState>) => {
    state = { ...state, ...patch };
    for (const l of listeners) l();
  };
  let loading: Promise<void> | null = null;

  return {
    getState: () => state,
    dataSaver: () => dataSaverOn(state),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    load(): Promise<void> {
      loading ??= Promise.all([storage.getItem(LOCALE_COOKIE), storage.getItem(DATA_SAVER_COOKIE)])
        .then(([locale, saver]) =>
          set({
            ready: true,
            locale: resolveLocale(locale, deviceLocale),
            dataSaverChoice: parseDataSaver(saver),
          }),
        )
        .catch(() => set({ ready: true }));
      return loading;
    },
    async setLocale(locale: Locale) {
      set({ locale });
      await storage.setItem(LOCALE_COOKIE, locale).catch(() => undefined);
    },
    async setDataSaver(choice: boolean | null) {
      set({ dataSaverChoice: choice });
      await (
        choice === null
          ? storage.removeItem(DATA_SAVER_COOKIE)
          : storage.setItem(DATA_SAVER_COOKIE, choice ? "1" : "0")
      ).catch(() => undefined);
    },
    setSlowNetwork(slowNetwork: boolean) {
      if (slowNetwork !== state.slowNetwork) set({ slowNetwork });
    },
  };
}
