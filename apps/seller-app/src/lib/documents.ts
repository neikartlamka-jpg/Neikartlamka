import { Platform } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { ts } from "@toumun/i18n/seller";
import { API_URL } from "./api";

/**
 * Shop documents on the phone: PDFs from the API (GET /pdf/report, /pdf/statement, signed in with the bearer
 * token the app already uses) and CSV files made on the phone. Each is saved to the cache, then handed to the
 * share sheet so the seller can save it, print it or send it on WhatsApp or email.
 * Errors are seller-facing messages.
 */

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, "-");

function docsDir(): Directory {
  const dir = new Directory(Paths.cache, "shop-documents");
  if (!dir.exists) dir.create({ idempotent: true });
  return dir;
}

async function share(uri: string, mimeType: string, UTI: string, dialogTitle: string) {
  if (!(await Sharing.isAvailableAsync()))
    throw new Error(ts("seller.files.cantShare"));
  await Sharing.shareAsync(uri, { mimeType, UTI, dialogTitle });
}

/** `path` like "/pdf/report?days=30". */
export async function sharePdf(opts: {
  path: string;
  fileName: string;
  title: string;
  token: string | null;
}): Promise<void> {
  if (Platform.OS === "web") throw new Error(ts("seller.files.useWebsite"));
  if (!opts.token) throw new Error(ts("seller.files.signInAgain"));
  const target = new File(docsDir(), safeName(opts.fileName));
  let file: File;
  try {
    file = await File.downloadFileAsync(`${API_URL}${opts.path}`, target, {
      headers: { Authorization: `Bearer ${opts.token}` },
      idempotent: true,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (/status 401/.test(msg)) throw new Error(ts("seller.files.signInAgain"));
    if (/status 403/.test(msg)) throw new Error(ts("seller.files.roleCantDownload"));
    if (/status 400/.test(msg)) throw new Error(ts("seller.files.shorterPeriod"));
    throw new Error(ts("seller.files.downloadFailed"));
  }
  await share(file.uri, "application/pdf", "com.adobe.pdf", opts.title);
}

const cell = (v: string | number) => {
  const s = String(v);
  // Quote anything with commas, quotes or line breaks; stop spreadsheet formulas from running.
  const safe = typeof v === "string" && /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Builds a CSV (with a header row) on the phone and opens the share sheet. */
export async function shareCsv(opts: {
  fileName: string;
  title: string;
  header: string[];
  rows: (string | number)[][];
}): Promise<void> {
  if (Platform.OS === "web") throw new Error(ts("seller.files.useWebsite"));
  const text = [opts.header, ...opts.rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const file = new File(docsDir(), safeName(opts.fileName));
  if (file.exists) file.delete();
  file.create();
  file.write(text);
  await share(file.uri, "text/csv", "public.comma-separated-values-text", opts.title);
}
