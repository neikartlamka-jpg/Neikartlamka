import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { API_URL } from "./api-client-factory";
import { tNow } from "./i18n";
import { getToken } from "./session";

/** Statuses that never get a tax invoice (same rule as the website's order page). */
export const NO_INVOICE = new Set(["payment_pending", "cancelled", "rejected"]);

/**
 * Downloads one shop's tax invoice (GET /pdf/invoice/:sellerOrderId, signed in with the bearer token the app
 * already uses) into the cache, then opens it in the phone's PDF viewer (Quick Look on iOS, the PDF app on
 * Android). If no viewer is available, the share sheet lets the customer save or send it.
 * Throws a customer-facing message on failure.
 */
export async function openInvoice(sellerOrderId: string, subOrderNo: string): Promise<void> {
  const t = tNow();
  const token = await getToken();
  if (!token) throw new Error(t("app.invoice.signInAgain"));
  const dir = new Directory(Paths.cache, "invoices");
  if (!dir.exists) dir.create({ idempotent: true });
  const target = new File(dir, `NEIKart-invoice-${subOrderNo.replace(/[^A-Za-z0-9-]/g, "")}.pdf`);
  let file: File;
  try {
    file = await File.downloadFileAsync(
      `${API_URL}/pdf/invoice/${encodeURIComponent(sellerOrderId)}`,
      target,
      {
        headers: { Authorization: `Bearer ${token}` },
        idempotent: true,
      },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/status 404/.test(msg))
      throw new Error(t("app.invoice.notYet"));
    if (/status 401/.test(msg)) throw new Error(t("app.invoice.signInAgain"));
    throw new Error(t("app.invoice.downloadFailed"));
  }
  try {
    await file.preview();
    return;
  } catch {
    // No viewer: fall through to the share sheet.
  }
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: "application/pdf",
      UTI: "com.adobe.pdf",
      dialogTitle: t("app.invoice.dialogTitle"),
    });
    return;
  }
  throw new Error(t("app.invoice.noViewer"));
}
