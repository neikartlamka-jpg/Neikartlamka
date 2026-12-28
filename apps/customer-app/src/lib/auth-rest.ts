import { API_URL } from "./api-client-factory";
import { appAuthHeaders } from "./client-id";
import { tNow } from "./i18n";

interface ErrorBody {
  message?: string;
}

async function post<T>(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(`${API_URL}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await appAuthHeaders()), ...headers },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & ErrorBody;
  if (!res.ok) {
    // The API's own sentence says how long to wait ("Please try again in 12 minutes").
    const t = tNow();
    if (res.status === 429) throw new Error(json.message || t("app.auth.tooManyTries"));
    const msg = json.message ?? "";
    if (/invalid otp|invalid code/i.test(msg)) throw new Error(t("app.auth.codeWrong"));
    if (/expired/i.test(msg)) throw new Error(t("app.auth.codeExpired"));
    if (/too many attempts/i.test(msg)) throw new Error(t("app.auth.tooManyCodes"));
    throw new Error(msg || t("app.auth.couldntSignIn"));
  }
  return { data: json, headers: res.headers };
}

export const sendOtp = (phoneNumber: string): Promise<{ message: string }> =>
  post<{ message: string }>("/phone-number/send-otp", { phoneNumber }).then((r) => r.data);

/**
 * A number with no account yet answers {consentRequired: true} for a correct code (nothing is created);
 * the app then sends the same code again with the consent.
 */
export async function verifyOtp(
  phoneNumber: string,
  code: string,
  consent?: { marketing: boolean },
): Promise<{
  status: boolean;
  consentRequired?: boolean;
  user?: { id: string; name: string };
  token: string | null;
}> {
  const body = {
    phoneNumber,
    code,
    disableSession: false,
    ...(consent ? { acceptTerms: true, marketing: consent.marketing, channel: "app" } : {}),
  };
  const { data, headers } = await post<{
    status: boolean;
    consentRequired?: boolean;
    user?: { id: string; name: string };
  }>("/phone-number/verify", body);
  return { ...data, token: headers.get("set-auth-token") };
}

export async function signOutRemote(token: string): Promise<void> {
  await post("/sign-out", {}, { Authorization: `Bearer ${token}` }).catch(() => undefined);
}

/** Dev-only helper: the API hands back the OTP it "sent" since no SMS goes out locally. */
export async function devOtp(phoneNumber: string): Promise<string | null> {
  if (!__DEV__) return null;
  try {
    const res = await fetch(`${API_URL}/dev/otp?phone=${encodeURIComponent(phoneNumber)}`);
    const json = (await res.json()) as { code: string | null };
    return json.code;
  } catch {
    return null;
  }
}
