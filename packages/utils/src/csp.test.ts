import { describe, expect, it } from "vitest";
import { buildCsp, securityHeaders } from "./csp";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(`${name} `));

describe("frame rules", () => {
  it("refuses framing by default, with X-Frame-Options to match", () => {
    expect(directive(buildCsp({ nonce: "n", dev: false }), "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(securityHeaders({ dev: false })["X-Frame-Options"]).toBe("DENY");
    expect(securityHeaders({ dev: false, frameAncestors: "self" })["X-Frame-Options"]).toBe("SAMEORIGIN");
  });

  it("allows only the listed origins (the admin's homepage preview) and drops X-Frame-Options, which can't list them", () => {
    const csp = buildCsp({ nonce: "n", dev: false, frameAncestors: ["https://admin.example.in/adminowner", "javascript:alert(1)", null] });
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors https://admin.example.in");
    expect(securityHeaders({ dev: false, frameAncestors: ["https://admin.example.in"] })).not.toHaveProperty("X-Frame-Options");
  });

  it("falls back to 'none' when the list has no valid origin", () => {
    expect(directive(buildCsp({ nonce: "n", dev: false, frameAncestors: [undefined, "not a url"] }), "frame-ancestors")).toBe(
      "frame-ancestors 'none'",
    );
  });

  it("adds extra frame sources by origin only", () => {
    const csp = buildCsp({ nonce: "n", dev: false, frameSources: ["https://neikart.in/preview/home?token=x", "data:text/html,hi"] });
    const fs = directive(csp, "frame-src")!;
    expect(fs).toContain(" https://neikart.in");
    expect(fs).not.toContain("token");
    expect(fs).not.toContain("data:");
  });
});

describe("security headers (phase3plan.md section 5)", () => {
  it("HSTS for two years with preload in production, none in local development", () => {
    expect(securityHeaders({ dev: false })["Strict-Transport-Security"]).toBe("max-age=63072000; includeSubDomains; preload");
    expect(securityHeaders({ dev: true })).not.toHaveProperty("Strict-Transport-Security");
  });

  it("scripts only by nonce + strict-dynamic, no plugins, framing refused, https forced", () => {
    const csp = buildCsp({ nonce: "abc", dev: false });
    expect(csp).toMatch(/script-src 'self' 'nonce-abc' 'strict-dynamic'/);
    expect(csp).not.toContain("'unsafe-inline' 'strict-dynamic'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("shop sites: camera, location and payment for this site only, everything else off", () => {
    const h = securityHeaders({ dev: false });
    expect(h["Permissions-Policy"]).toContain("geolocation=(self)");
    expect(h["Permissions-Policy"]).toContain("microphone=()");
    expect(h["Permissions-Policy"]).toContain("browsing-topics=()");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h).not.toHaveProperty("Cache-Control");
  });

  it("admin panel: never cached, not indexed, no device permissions, isolated window", () => {
    const h = securityHeaders({ dev: false, frameAncestors: "self", staffOnly: true });
    expect(h["Cache-Control"]).toBe("private, no-store, max-age=0");
    expect(h["X-Robots-Tag"]).toBe("noindex, nofollow");
    expect(h["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(h["Permissions-Policy"]).not.toContain("(self)");
    expect(h["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(h["Strict-Transport-Security"]).toContain("preload");
  });
});
