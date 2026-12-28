import { orderStatusLabel } from "@toumun/i18n";
import { getPrefs } from "@/lib/prefs";

/** An order status in the visitor's language (English keeps the server's wording). Server component. */
export async function StatusText({ status, label }: { status: string; label: string }) {
  return <>{orderStatusLabel((await getPrefs()).locale, status, label)}</>;
}
