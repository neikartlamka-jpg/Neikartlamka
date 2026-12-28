import { createORPCClient, type ClientContext, type ClientLink } from "@orpc/client";
import type { ApiClient, ApiClientOptions } from "./index";

/**
 * The API client for web pages. Same calls and errors as `createApiClient`, but the RPC transport
 * (RPCLink and its serializers, about 6 KB gzipped) is downloaded on the first call instead of with the
 * page: most pages make no call before they are interactive. Kept apart from index.ts so a page that
 * imports this never pulls the transport in statically.
 */
export function createBrowserApiClient({
  baseUrl,
  headers,
  credentials = "include",
  fetch: f,
}: ApiClientOptions): ApiClient {
  let link: Promise<ClientLink<ClientContext>> | null = null;
  const load = () =>
    import("@orpc/client/fetch").then(
      ({ RPCLink }) =>
        new RPCLink({
          url: `${baseUrl.replace(/\/$/, "")}/rpc`,
          headers: async () => (headers ? await headers() : {}),
          fetch: (request, init) => (f ?? fetch)(request, { ...init, credentials }),
        }),
    );
  return createORPCClient({
    call: async (path, input, options) => {
      link ??= load().catch((e: unknown) => {
        link = null; // offline: try the download again on the next call
        throw e;
      });
      return (await link).call(path, input, options);
    },
  });
}

export { ORPCError, isDefinedError, safe } from "@orpc/client";
