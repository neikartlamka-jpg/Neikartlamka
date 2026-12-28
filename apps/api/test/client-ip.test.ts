import { describe, expect, it, vi } from "vitest";

const load = async (token?: string, proxy: "cloudflare" | "proxy" | "none" = "proxy") => {
  vi.resetModules();
  vi.doMock("../src/env", async (orig) => {
    const real = (await orig()) as { env: Record<string, unknown> };
    return { ...real, env: { ...real.env, INTERNAL_API_TOKEN: token, TRUSTED_PROXY: proxy } };
  });
  return (await import("../src/lib/client-ip")).visitorIp;
};
const from = (h: Record<string, string>) => (name: string) => h[name];

describe("visitor address for rate limits", () => {
  it("trusts the websites' x-visitor-ip only with the shared token", async () => {
    const visitorIp = await load("t".repeat(40));
    expect(
      visitorIp(
        from({
          "x-internal-token": "t".repeat(40),
          "x-visitor-ip": "203.0.113.9",
          "x-forwarded-for": "10.0.0.2",
        }),
      ),
    ).toBe("203.0.113.9");
    expect(
      visitorIp(
        from({
          "x-internal-token": "wrong",
          "x-visitor-ip": "203.0.113.9",
          "x-forwarded-for": "10.0.0.2",
        }),
      ),
    ).toBe("10.0.0.2");
  });
  it("ignores x-visitor-ip when no token is configured", async () => {
    const visitorIp = await load(undefined);
    expect(visitorIp(from({ "x-internal-token": "x", "x-visitor-ip": "203.0.113.9" }))).toBeNull();
  });

  // Forwarded headers are set by whoever sends the request, so a lockout keyed on them can be dodged by changing them.
  it("TRUSTED_PROXY=none (the default): proxy headers are ignored; the connection address is used", async () => {
    const visitorIp = await load(undefined, "none");
    const spoofed = from({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.1.1.1" });
    expect(visitorIp(spoofed)).toBeNull();
    expect(visitorIp(spoofed, "192.0.2.10")).toBe("192.0.2.10");
  });
  it("TRUSTED_PROXY=cloudflare: only CF-Connecting-IP counts", async () => {
    const visitorIp = await load(undefined, "cloudflare");
    expect(visitorIp(from({ "cf-connecting-ip": "198.51.100.7", "x-forwarded-for": "1.1.1.1" }))).toBe("198.51.100.7");
    expect(visitorIp(from({ "x-forwarded-for": "1.1.1.1" }), "192.0.2.10")).toBe("192.0.2.10");
  });
  it("TRUSTED_PROXY=proxy: only the hop our proxy added (the last X-Forwarded-For entry) counts", async () => {
    const visitorIp = await load(undefined, "proxy");
    // The client wrote 1.1.1.1 itself; our proxy appended the address it saw.
    expect(visitorIp(from({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("2.2.2.2");
    expect(visitorIp(from({ "cf-connecting-ip": "198.51.100.7" }), "192.0.2.10")).toBe("192.0.2.10");
  });
});

describe("the address handed to Better Auth", () => {
  const loadHeaders = async (proxy: "cloudflare" | "proxy" | "none") => {
    vi.resetModules();
    vi.doMock("../src/env", async (orig) => {
      const real = (await orig()) as { env: Record<string, unknown> };
      return { ...real, env: { ...real.env, INTERNAL_API_TOKEN: undefined, TRUSTED_PROXY: proxy } };
    });
    return await import("../src/lib/client-ip");
  };
  // A minimal Hono-like context: headers plus the node-server socket address.
  const ctx = (h: Record<string, string>, remote: string) =>
    ({
      req: { header: (n: string) => h[n], raw: new Request("http://api.test/api/auth/x", { headers: h }) },
      env: { incoming: { socket: { remoteAddress: remote } } },
    }) as never;

  it("drops a client-sent x-tb-client-ip and ignores X-Forwarded-For with TRUSTED_PROXY=none", async () => {
    const { authHeaders, AUTH_IP_HEADER } = await loadHeaders("none");
    const h = authHeaders(ctx({ "x-tb-client-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" }, "198.51.100.7"));
    expect(h.get(AUTH_IP_HEADER)).toBe("198.51.100.7");
  });
  it("uses Cloudflare's header only in cloudflare mode, and nothing for our own servers on loopback", async () => {
    const { authHeaders, AUTH_IP_HEADER } = await loadHeaders("cloudflare");
    expect(authHeaders(ctx({ "cf-connecting-ip": "203.0.113.5" }, "198.51.100.7")).get(AUTH_IP_HEADER)).toBe("203.0.113.5");
    expect(authHeaders(ctx({ "x-tb-client-ip": "1.2.3.4" }, "127.0.0.1")).get(AUTH_IP_HEADER)).toBeNull();
  });
});
