import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { ContractRouterClient } from "@orpc/contract";
import type { Contract } from "@toumun/contracts";

export type ApiClient = ContractRouterClient<Contract>;

export interface ApiClientOptions {
  baseUrl: string;
  /** Extra headers per request (e.g. forwarded cookies on the server, session token in the apps). */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** "include" on the web (cookie sessions), "omit" in the apps (token header). */
  credentials?: RequestCredentials;
  fetch?: typeof fetch;
}

/** Typed client for the NEIKart API, shared by the websites and the apps. */
export function createApiClient({ baseUrl, headers, credentials = "include", fetch: f }: ApiClientOptions): ApiClient {
  const link = new RPCLink({
    url: `${baseUrl.replace(/\/$/, "")}/rpc`,
    headers: async () => (headers ? await headers() : {}),
    fetch: (request, init) => (f ?? fetch)(request, { ...init, credentials }),
  });
  return createORPCClient(link);
}

export { ORPCError, isDefinedError, safe } from "@orpc/client";
