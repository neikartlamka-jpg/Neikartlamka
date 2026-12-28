import { renditionFor } from "@toumun/i18n";
import { API_URL } from "./api-client-factory";
import { prefs } from "./prefs";

/**
 * Maps an image key to a rendition URL on the API's media route. Null keys render as empty placeholders.
 * With data saver on (chosen, or a slow connection) it asks for a smaller rendition, at most 400 px.
 */
export function mediaUrl(key: string | null | undefined, width = 400): string | null {
  if (!key) return null;
  return `${API_URL}/media/${key}/${renditionFor(width, prefs.dataSaver())}.webp`;
}
