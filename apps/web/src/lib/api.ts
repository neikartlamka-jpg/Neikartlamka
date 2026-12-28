import "server-only";
import { createApiClient } from "@toumun/api-client";
import { fetchWithoutBlankImages } from "./blank-images";
import { visitorHeaders } from "./visitor";

/** Server-side API client (Server Components and Server Actions). */
export const api = createApiClient({
  baseUrl: process.env.API_URL ?? "http://localhost:4000",
  credentials: "omit",
  headers: visitorHeaders,
  fetch: fetchWithoutBlankImages,
});
