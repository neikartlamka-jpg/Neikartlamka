import type { AppMessageKey as MessageKey } from "@toumun/i18n/app";
import { color } from "@toumun/ui-native";
import * as WebBrowser from "expo-web-browser";
import { SITE_URL } from "./links";

/**
 * The policy pages live on the website (one source of truth); the app opens them in an in-app browser.
 * Show `t(page.titleKey)`.
 */
export const LEGAL_PAGES = [
  { slug: "terms", titleKey: "footer.terms" },
  { slug: "privacy", titleKey: "app.legal.privacyPolicy" },
  { slug: "returns", titleKey: "footer.returnsRefunds" },
  { slug: "grievance", titleKey: "footer.grievance" },
] as const satisfies readonly { slug: string; titleKey: MessageKey }[];

export type LegalSlug = (typeof LEGAL_PAGES)[number]["slug"] | "shipping" | "cancellation";

export function openLegal(slug: LegalSlug): void {
  void WebBrowser.openBrowserAsync(`${SITE_URL}/legal/${slug}`, {
    toolbarColor: color.surface,
    controlsColor: color.navy,
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
  }).catch(() => undefined);
}
