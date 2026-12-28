import { timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { env } from "../env";
import { AUTH_DEVICE_HEADER, deviceKey } from "./device-id";

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * The visitor's address for limits, lockouts and logs. The websites call the API from their own servers, so they
 * pass the shopper's address on: trusted as `x-visitor-ip` only with the shared INTERNAL_API_TOKEN. Otherwise the
 * proxy header named by TRUSTED_PROXY (env.ts), and with "none" (the default) no header at all: anyone can send
 * CF-Connecting-IP or X-Forwarded-For, so they only count when the API is reachable through that proxy alone.
 * `remote` is the connection's own address (requestIp passes it).
 */
export function visitorIp(get: (name: string) => string | undefined, remote: string | null = null): string | null {
  const token = env.INTERNAL_API_TOKEN;
  if (token) {
    const given = get("x-internal-token");
    const ip = get("x-visitor-ip");
    if (given && same(given, token)) {
      if (ip) return ip;
      // The websites' own server-side calls (no shopper behind them) count as server traffic, as before.
      return null;
    }
  }
  if (env.TRUSTED_PROXY === "cloudflare") return get("cf-connecting-ip")?.trim() || remote;
  if (env.TRUSTED_PROXY === "proxy") {
    // Our proxy appends the address it saw, so only the last entry is trustworthy; earlier ones are the client's.
    const hops = (get("x-forwarded-for") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    return hops.at(-1) ?? remote;
  }
  return remote;
}

/** The TCP peer address of a Hono request on @hono/node-server (null in tests and other runtimes). */
function socketAddress(c: Context): string | null {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  return incoming?.socket?.remoteAddress ?? null;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/**
 * visitorIp for a Hono request. A loopback peer is our own server (a website rendering a page, a local proxy), not a
 * visitor, so it counts as server traffic (null), as it did before addresses were read from the connection.
 */
export const requestIp = (c: Context): string | null => {
  const remote = socketAddress(c);
  return visitorIp((n) => c.req.header(n), remote && LOOPBACK.has(remote) ? null : remote);
};

/** The one header Better Auth reads the visitor's address from (packages/auth advanced.ipAddress). */
export const AUTH_IP_HEADER = "x-tb-client-ip";

/**
 * Headers for a request handed to Better Auth: the visitor's address as worked out by requestIp (TRUSTED_PROXY,
 * internal token), never a value the client sent. Better Auth's own limiter would otherwise trust X-Forwarded-For.
 */
export function authHeaders(c: Context, from: Headers = c.req.raw.headers): Headers {
  const headers = new Headers(from);
  headers.delete(AUTH_IP_HEADER);
  headers.delete(AUTH_DEVICE_HEADER);
  const ip = requestIp(c);
  if (ip) headers.set(AUTH_IP_HEADER, ip);
  // The device, as worked out by the sign-in routes' middleware (lib/device-id.ts); never a client-sent value.
  const device = deviceKey(c);
  if (device) headers.set(AUTH_DEVICE_HEADER, device);
  return headers;
}
