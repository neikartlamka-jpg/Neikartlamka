/** "800 m", "2.4 km", with a no-break space so the unit never wraps away from the number. */
export function distanceText(m: number | null): string | null {
  if (m == null) return null;
  if (m < 1000) return `${Math.max(50, Math.round(m / 50) * 50)}\u00a0m`;
  return `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)}\u00a0km`;
}

import { arrivalText } from "@toumun/domain";
import type { Locale, Translate } from "@toumun/i18n";

/** "Arrives in 35–45 min", "Arrives tomorrow, 8–9 am", or a made-to-order "Ready in 12 days" (shared with the app). */
export { arrivalText as arrival };

/**
 * The same phrase in the page's language. The API sends the ETA as English text (packages/domain
 * delivery.ts), so other languages rebuild it from its known shapes; English stays exactly as before.
 */
export function arrivalIn(locale: Locale, eta: string, t: Translate): string {
  if (locale === "en") return arrivalText(eta);
  let m: RegExpMatchArray | null;
  if ((m = eta.match(/^(\d+–\d+) min$/))) return t("web.eta.inMin", { range: m[1]! });
  if ((m = eta.match(/^Today, in (\d+–\d+) minutes$/))) return t("web.eta.todayIn", { range: m[1]! });
  if ((m = eta.match(/^Made to order: ready in (\d+) days?, then delivered$/)))
    return t("web.eta.madeToOrder", { days: Number(m[1]) });
  if ((m = eta.match(/^Ready in (\d+) days?$/))) return t("web.eta.readyIn", { days: Number(m[1]) });
  if ((m = eta.match(/^(Today|Tomorrow), (.+?)(, in the first delivery hour)?$/)))
    return t(m[1] === "Today" ? "web.eta.todaySlot" : "web.eta.tomorrowSlot", { slot: m[2]! });
  return arrivalText(eta);
}


export { bareLandmark } from "@toumun/domain";
