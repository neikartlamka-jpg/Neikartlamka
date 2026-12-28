import { color } from "@toumun/ui-native";
import * as WebBrowser from "expo-web-browser";

/** The website (one source of truth for the policy pages). */
export const SITE_URL = process.env.EXPO_PUBLIC_SITE_URL ?? "https://neikart.in";

export type LegalSlug = "terms" | "privacy" | "seller-terms" | "returns" | "grievance";

/** Opens a policy page from the website in an in-app browser (also for signed-out people). */
export function openLegal(slug: LegalSlug): void {
  void WebBrowser.openBrowserAsync(`${SITE_URL}/legal/${slug}`, {
    toolbarColor: color.surface,
    controlsColor: color.navy,
    presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
  }).catch(() => undefined);
}
