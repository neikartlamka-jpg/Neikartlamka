import { describe, expect, it } from "vitest";
import { buildEnvelope, parseDsn, scrubPii, stripQuery } from "@toumun/utils/sentry";

describe("Sentry DSN parser", () => {
  it("parses a sentry.io DSN into the envelope endpoint", () => {
    expect(parseDsn("https://abc123@o4507.ingest.sentry.io/4508123")).toEqual({
      publicKey: "abc123",
      projectId: "4508123",
      envelopeUrl: "https://o4507.ingest.sentry.io/api/4508123/envelope/",
    });
  });

  it("keeps a self-hosted path prefix and port", () => {
    expect(parseDsn("http://key@sentry.local:9000/sub/7")?.envelopeUrl).toBe("http://sentry.local:9000/sub/api/7/envelope/");
  });

  it("rejects blank or malformed DSNs", () => {
    for (const bad of [undefined, "", "not a url", "https://o1.ingest.sentry.io/1", "https://key@o1.ingest.sentry.io/", "ftp://key@host/1"]) expect(parseDsn(bad)).toBeNull();
  });
});

describe("Sentry PII scrubbing", () => {
  it("removes phones, emails and codes", () => {
    const out = scrubPii("OTP 482913 for +919876543210 (also 98765 43210, +91-9876543210) sent to someone@example.com");
    expect(out).not.toMatch(/482913|9876543210|98765 43210|someone@example\.com/);
    expect(out).toContain("[phone]");
    expect(out).toContain("[email]");
    expect(out).toContain("[code]");
  });

  it("drops query strings from paths", () => {
    expect(stripQuery("/dev/otp?phone=%2B919876543210#x")).toBe("/dev/otp");
  });

  it("builds an envelope with no PII in it", () => {
    const dsn = parseDsn("https://k@o1.ingest.sentry.io/2")!;
    const err = new Error("Could not send code 123456 to +919812345678 / a.b@c.in");
    const { eventId, body } = buildEnvelope(dsn, err, { tags: { kind: "test" }, request: { method: "POST", path: "/rpc/x?phone=9812345678" } });
    const [header, item, event] = body.trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(header).toMatchObject({ event_id: eventId });
    expect(item).toEqual({ type: "event" });
    expect(eventId).toMatch(/^[0-9a-f]{32}$/);
    expect(event).toMatchObject({ level: "error", tags: { kind: "test" }, request: { method: "POST", url: "/rpc/x" } });
    expect(body).not.toMatch(/123456|9812345678|a\.b@c\.in/);
  });
});
