import { createApiClient, type ApiClient } from "@toumun/api-client";

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:4000";

export function createClient(token: string | null): ApiClient {
  return createApiClient({
    baseUrl: API_URL,
    credentials: "omit",
    headers: (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {}),
  });
}
