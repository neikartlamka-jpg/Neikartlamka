"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { CATALOGUES, translatorFor, type Catalogue, type Translate } from "./index";
import { DEFAULT_LOCALE, type Locale } from "./locales";
import { dataSaverOn, type PrefsState, type PrefsStore } from "./store";

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE);
const MessagesContext = createContext<Partial<Catalogue> | null>(null);
const DataSaverContext = createContext(false);

/**
 * Provides the chosen language and data-saver state to web (client components) and the Expo apps.
 * `messages` is that language's catalogue (`CATALOGUES[locale]`); leave it out for English. Only the
 * catalogue passed here reaches the browser, not all of them.
 */
export function PreferencesProvider({
  locale,
  dataSaver,
  messages,
  children,
}: {
  locale: Locale;
  dataSaver: boolean;
  messages?: Partial<Catalogue>;
  children: ReactNode;
}) {
  return (
    <LocaleContext value={locale}>
      <MessagesContext value={messages ?? null}>
        <DataSaverContext value={dataSaver}>{children}</DataSaverContext>
      </MessagesContext>
    </LocaleContext>
  );
}

const ENGLISH: Partial<Catalogue> = {};
const translators = new WeakMap<Partial<Catalogue>, Map<Locale, Translate>>();
/** One translator per catalogue and language, so `t` keeps its identity between renders. */
function translator(locale: Locale, messages: Partial<Catalogue>): Translate {
  let byLocale = translators.get(messages);
  if (!byLocale) translators.set(messages, (byLocale = new Map()));
  let t = byLocale.get(locale);
  if (!t) byLocale.set(locale, (t = translatorFor(locale, messages)));
  return t;
}

export const useLocale = (): Locale => useContext(LocaleContext);
export const useT = (): Translate =>
  translator(useContext(LocaleContext), useContext(MessagesContext) ?? ENGLISH);
export const useDataSaver = (): boolean => useContext(DataSaverContext);

/** Reads a prefs store (Expo apps) and re-renders on change. */
export function usePrefsState(store: PrefsStore): PrefsState {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

/** PreferencesProvider fed from a prefs store (Expo apps). */
export function PrefsStoreProvider({
  store,
  children,
}: {
  store: PrefsStore;
  children: ReactNode;
}) {
  const state = usePrefsState(store);
  return (
    <PreferencesProvider
      locale={state.locale}
      dataSaver={dataSaverOn(state)}
      messages={CATALOGUES[state.locale]}
    >
      {children}
    </PreferencesProvider>
  );
}
