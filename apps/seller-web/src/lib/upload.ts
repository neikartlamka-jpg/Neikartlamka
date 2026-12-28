import { API_URL } from "./client-api";
import { ts } from "@toumun/i18n/seller";

/** Sends one file to an upload endpoint with the session cookie. Returns the JSON body, or throws a readable sentence. */
export async function uploadFile<T>(
  path: "/upload/image" | "/upload/kyc" | "/upload/dispute-photo",
  file: File,
  fields: Record<string, string> = {},
): Promise<T> {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  body.set("file", file);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method: "POST", credentials: "include", body });
  } catch {
    throw new Error(ts("seller.common.offline"));
  }
  const json = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(json.message ?? ts("seller.common.uploadFailed"));
  return json;
}
