/**
 * A tiny Sentry client: one error event per call, posted as an envelope with fetch. No SDK, so it runs in
 * Node, the worker and Next's server and edge runtimes alike. Payloads are scrubbed of phone numbers,
 * email addresses and one-time codes, and never carry headers, cookies, query strings or request bodies.
 */

export interface SentryDsn {
  publicKey: string;
  projectId: string;
  /** Where envelopes go: `<protocol>://<host>[/<path>]/api/<project>/envelope/`. */
  envelopeUrl: string;
}

/** `https://<key>@o123.ingest.sentry.io/456` → its parts, or null when the DSN is blank or malformed. */
export function parseDsn(dsn: string | undefined | null): SentryDsn | null {
  if (!dsn) return null;
  let u: URL;
  try {
    u = new URL(dsn);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const publicKey = decodeURIComponent(u.username);
  const parts = u.pathname.split("/").filter(Boolean);
  const projectId = parts.pop();
  if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
  const path = parts.length ? `/${parts.join("/")}` : "";
  return { publicKey, projectId, envelopeUrl: `${u.protocol}//${u.host}${path}/api/${projectId}/envelope/` };
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Indian mobiles, with or without +91, spaces or dashes.
const PHONE = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const OTP = /\b(otp|code|pin|passcode)(\W{0,3})\d{4,8}\b/gi;

/** Removes phone numbers, email addresses and one-time codes from free text. */
export function scrubPii(text: string): string {
  return text.replace(EMAIL, "[email]").replace(OTP, "$1$2[code]").replace(PHONE, "[phone]");
}

/** A URL or path with its query string and fragment dropped (queries can carry phones or tokens). */
export const stripQuery = (pathOrUrl: string) => pathOrUrl.split(/[?#]/)[0] ?? "";

interface Frame {
  function?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

function frames(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const out: Frame[] = [];
  for (const line of stack.split("\n").slice(1, 51)) {
    const m = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    const filename = m[2]!;
    out.push({ function: m[1] ?? "?", filename: scrubPii(filename), lineno: Number(m[3]), colno: Number(m[4]), in_app: !filename.includes("node_modules") && !filename.startsWith("node:") });
  }
  // Sentry wants the oldest call first.
  return out.reverse();
}

export interface CaptureOptions {
  environment?: string;
  release?: string;
  serverName?: string;
  /** Short, non-personal labels (route, job name, app). */
  tags?: Record<string, string | undefined>;
  /** Extra non-personal context. Strings are scrubbed. */
  extra?: Record<string, unknown>;
  request?: { method?: string; path?: string };
  level?: "fatal" | "error" | "warning";
}

const hex32 = () => crypto.randomUUID().replace(/-/g, "");

/** Builds the envelope body for one exception. Exported for tests. */
export function buildEnvelope(dsn: SentryDsn, error: unknown, opts: CaptureOptions = {}): { eventId: string; body: string } {
  const err = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Non-error thrown");
  const digest = typeof error === "object" && error !== null && "digest" in error ? String((error as { digest: unknown }).digest) : undefined;
  const eventId = hex32();
  const tags = Object.fromEntries(Object.entries({ ...opts.tags, digest }).filter((e): e is [string, string] => typeof e[1] === "string").map(([k, v]) => [k, scrubPii(v).slice(0, 200)]));
  const extra = Object.fromEntries(Object.entries(opts.extra ?? {}).map(([k, v]) => [k, typeof v === "string" ? scrubPii(v) : v]));
  const event = {
    event_id: eventId,
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: opts.level ?? "error",
    environment: opts.environment,
    release: opts.release,
    server_name: opts.serverName,
    tags,
    extra,
    request: opts.request ? { method: opts.request.method, url: opts.request.path ? scrubPii(stripQuery(opts.request.path)) : undefined } : undefined,
    exception: { values: [{ type: err.name || "Error", value: scrubPii(err.message).slice(0, 2000), stacktrace: { frames: frames(err.stack) } }] },
  };
  const header = { event_id: eventId, sent_at: new Date().toISOString() };
  return { eventId, body: `${JSON.stringify(header)}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}\n` };
}

/** Sends one error to Sentry. Never throws; resolves to the event id, or null when not sent. */
export async function captureException(dsnString: string | undefined | null, error: unknown, opts: CaptureOptions = {}): Promise<string | null> {
  const dsn = parseDsn(dsnString);
  if (!dsn) return null;
  try {
    const { eventId, body } = buildEnvelope(dsn, error, opts);
    const res = await fetch(dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=neikart-fetch/1.0`,
      },
      body,
      signal: AbortSignal.timeout(5_000),
    });
    return res.ok ? eventId : null;
  } catch {
    return null;
  }
}
