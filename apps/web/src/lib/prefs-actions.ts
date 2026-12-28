"use server";

import { cookies } from "next/headers";
import { DATA_SAVER_COOKIE, LOCALE_COOKIE, isLocale } from "@toumun/i18n";

const YEAR = 60 * 60 * 24 * 365;
const opts = {
  path: "/",
  maxAge: YEAR,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
};

/** Saves the language choice. The caller refreshes the page so server text follows. */
export async function setLocale(locale: string): Promise<void> {
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, opts);
}

/** Saves data saver on/off ("auto" goes back to following the connection). */
export async function setDataSaver(value: "on" | "off" | "auto"): Promise<void> {
  const jar = await cookies();
  if (value === "auto") jar.delete(DATA_SAVER_COOKIE);
  else jar.set(DATA_SAVER_COOKIE, value === "on" ? "1" : "0", opts);
}
