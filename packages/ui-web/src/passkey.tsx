"use client";

import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "./button";
import { cn } from "./cn";
import { JUST_SIGNED_IN_KEY, markJustSignedIn } from "./passkey-flag";

export { markJustSignedIn };

/**
 * Passkeys on the web (phase1plan.md: "Sign in faster next time with your fingerprint").
 * Shared by the shop and seller sites; each passes its API base URL. Native apps don't use this.
 */

const SNOOZE_KEY = "neikart.passkeyOffer.snoozedAt";
const SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The Better Auth client (with @simplewebauthn) is loaded only where a passkey control is on screen, not
 * with every page: the controls below start the download when they appear, well before the tap.
 */
async function makeClient(apiUrl: string) {
  const [{ createAuthClient }, { passkeyClient }] = await Promise.all([
    import("better-auth/client"),
    import("@better-auth/passkey/client"),
  ]);
  return createAuthClient({
    baseURL: apiUrl,
    basePath: "/api/auth",
    fetchOptions: { credentials: "include" },
    plugins: [passkeyClient()],
  });
}
const clients = new Map<string, ReturnType<typeof makeClient>>();
function client(apiUrl: string) {
  let c = clients.get(apiUrl);
  if (!c) {
    clients.set(apiUrl, (c = makeClient(apiUrl)));
    // A failed download (offline) is retried on the next tap.
    c.catch(() => clients.delete(apiUrl));
  }
  return c;
}

const noop = () => () => {};
/** True only in a browser that can do WebAuthn. Always false on the server, so the first render matches. */
export function usePasskeySupported(): boolean {
  return useSyncExternalStore(
    noop,
    () => typeof window !== "undefined" && typeof window.PublicKeyCredential === "function",
    () => false,
  );
}

const CANCELLED = new Set([
  "AUTH_CANCELLED",
  "ERROR_CEREMONY_ABORTED",
  "REGISTRATION_CANCELLED",
  "NotAllowedError",
]);
function readable(
  err: { code?: string; message?: string; status?: number } | null | undefined,
  fallback: string,
): string | null {
  if (!err) return fallback;
  if (err.code && CANCELLED.has(err.code)) return null;
  if (
    err.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" ||
    err.code === "PREVIOUSLY_REGISTERED"
  )
    return "This device already has a passkey for your account.";
  if (err.code === "SESSION_NOT_FRESH" || err.status === 403)
    return "For your safety, please sign out and sign in again, then add the passkey.";
  if (err.status === 429) return "Too many tries. Please wait a minute and try again.";
  return fallback;
}

interface PasskeyRow {
  id: string;
  name?: string | null;
  createdAt: string;
  deviceType?: string;
}

async function listPasskeys(apiUrl: string): Promise<PasskeyRow[]> {
  const res = await fetch(`${apiUrl}/api/auth/passkey/list-user-passkeys`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error("Couldn't load your passkeys.");
  return (await res.json()) as PasskeyRow[];
}

async function deletePasskey(apiUrl: string, id: string): Promise<void> {
  const res = await fetch(`${apiUrl}/api/auth/passkey/delete-passkey`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
  });
  if (!res.ok) throw new Error("Couldn't remove that passkey. Please try again.");
}

async function addPasskey(apiUrl: string): Promise<string | null> {
  const r = await (await client(apiUrl)).passkey.addPasskey({ name: deviceLabel() });
  return r?.error ? readable(r.error, "Couldn't set up the passkey. Please try again.") : null;
}

/** "Android phone", "iPhone", "Mac"… so the list in settings is recognisable. Never sent anywhere else. */
function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows computer";
  if (/CrOS/.test(ua)) return "Chromebook";
  return "This device";
}

/**
 * "Sign in with a passkey": a secondary button for the sign-in screen. Renders nothing where the
 * browser has no WebAuthn. `onError(null)` clears a previous message; a cancelled prompt is not an error.
 */
export function PasskeySignInButton({
  apiUrl,
  icon,
  disabled,
  onSignedIn,
  onError,
  className,
}: {
  apiUrl: string;
  icon?: ReactNode;
  className?: string;
  disabled?: boolean;
  onSignedIn: () => void;
  onError: (message: string | null) => void;
}) {
  const supported = usePasskeySupported();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (supported) client(apiUrl).catch(() => {});
  }, [supported, apiUrl]);
  if (!supported) return null;
  return (
    <Button
      variant="ghost"
      size="lg"
      full
      loading={busy}
      disabled={disabled}
      className={className}
      onClick={async () => {
        setBusy(true);
        onError(null);
        try {
          const r = await (await client(apiUrl)).signIn.passkey();
          if (r?.error) {
            const msg = readable(
              r.error,
              "That passkey didn't work. Sign in with your mobile number or email instead.",
            );
            if (msg) onError(msg);
            return;
          }
          onSignedIn();
        } catch {
          onError("Couldn't reach NEIKart. Check your connection and try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      {icon}
      Sign in with a passkey
    </Button>
  );
}

function snoozed(): boolean {
  try {
    const at = Number(localStorage.getItem(SNOOZE_KEY) ?? 0);
    return Number.isFinite(at) && Date.now() - at < SNOOZE_MS;
  } catch {
    return true;
  }
}

/**
 * The one-time offer after a sign-in. Mount once in the signed-in layout. It shows only when the
 * previous page called `markJustSignedIn()`, the browser supports passkeys, the user has none yet and
 * they didn't pick "Not now" in the last 30 days.
 */
/** `className` places the card (e.g. above a bottom tab bar). */
export function PasskeyOffer({
  apiUrl,
  icon,
  className,
}: {
  apiUrl: string;
  icon?: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const [state, setState] = useState<"hidden" | "offer" | "busy" | "done">("hidden");
  const [error, setError] = useState<string | null>(null);

  // Read once per mount, clear in the effect: React's dev double-run of effects must not lose the flag.
  const [flagged] = useState(() => {
    try {
      return typeof window !== "undefined" && sessionStorage.getItem(JUST_SIGNED_IN_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      sessionStorage.removeItem(JUST_SIGNED_IN_KEY);
    } catch {
      /* storage blocked */
    }
    if (!flagged || typeof window.PublicKeyCredential !== "function" || snoozed()) return;
    let live = true;
    listPasskeys(apiUrl)
      .then((rows) => {
        if (live && rows.length === 0) {
          setState("offer");
          client(apiUrl).catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [apiUrl, flagged]);

  if (state === "hidden") return null;
  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "max-w-md shadow-lg fixed inset-x-3 bottom-3 z-40 mx-auto rounded-md border border-line bg-surface p-4 md:right-6 md:bottom-6 md:left-auto",
        className,
      )}
    >
      {state === "done" ? (
        <div className="flex items-start justify-between gap-3" role="status">
          <p id={titleId} className="text-body-sm text-ink">
            All set. Next time, choose{" "}
            <strong className="font-medium">Sign in with a passkey</strong>.
          </p>
          <Button variant="ghost" size="sm" onClick={() => setState("hidden")}>
            Close
          </Button>
        </div>
      ) : (
        <>
          <div className="flex gap-3">
            {icon ? (
              <span aria-hidden="true" className="mt-0.5 shrink-0 text-navy">
                {icon}
              </span>
            ) : null}
            <div>
              <h2 id={titleId} className="text-body font-semibold text-ink">
                Sign in faster next time with your fingerprint or face
              </h2>
              <p className="mt-1 text-body-sm text-ink-2">
                Use this device&apos;s screen lock instead of waiting for a code.
              </p>
            </div>
          </div>
          {error ? (
            <p
              role="alert"
              className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
            >
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={state === "busy"}
              onClick={() => {
                try {
                  localStorage.setItem(SNOOZE_KEY, String(Date.now()));
                } catch {
                  /* storage blocked: it just won't be remembered */
                }
                setState("hidden");
              }}
            >
              Not now
            </Button>
            <Button
              size="sm"
              loading={state === "busy"}
              onClick={async () => {
                setState("busy");
                setError(null);
                const msg = await addPasskey(apiUrl).catch(
                  () => "Couldn't set up the passkey. Please try again.",
                );
                if (msg) setError(msg);
                setState(msg === null ? "done" : "offer");
              }}
            >
              Set up
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/** Words the passkey list says. Defaults are English; the shop site passes its translations. */
export interface PasskeyListCopy {
  title: string;
  intro: string;
  none: string;
  add: string;
  remove: string;
  fallbackName: string;
  removeLabel: (name: string) => string;
  confirmRemove: string;
  addFailed: string;
  added: (date: Date) => string;
}

const PASSKEY_LIST_COPY: PasskeyListCopy = {
  title: "Passkeys",
  intro: "Sign in with your fingerprint, face or screen lock instead of a code.",
  none: "No passkeys yet.",
  add: "Add a passkey",
  remove: "Remove",
  fallbackName: "Passkey",
  removeLabel: (name) => `Remove passkey ${name}`.trim(),
  confirmRemove: "Remove this passkey? You can still sign in with your mobile number or email.",
  addFailed: "Couldn't set up the passkey. Please try again.",
  added: (d) =>
    `Added ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`,
};

/** Settings: the account's passkeys, with "Add a passkey" and "Remove". Hidden where WebAuthn isn't available. */
export function PasskeyList({
  apiUrl,
  className,
  copy: copyIn,
}: {
  apiUrl: string;
  className?: string;
  copy?: Partial<PasskeyListCopy>;
}) {
  const copy = { ...PASSKEY_LIST_COPY, ...copyIn };
  const supported = usePasskeySupported();
  const headingId = useId();
  const [rows, setRows] = useState<PasskeyRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    let live = true;
    listPasskeys(apiUrl)
      .then((r) => live && setRows(r))
      .catch((e: Error) => live && setError(e.message));
    client(apiUrl).catch(() => {});
    return () => {
      live = false;
    };
  }, [apiUrl, supported]);

  if (!supported) return null;
  const refresh = async () => setRows(await listPasskeys(apiUrl));

  return (
    <section aria-labelledby={headingId} className={className}>
      <h2 id={headingId} className="text-h3 font-semibold text-ink">
        {copy.title}
      </h2>
      <p className="mt-1 text-body-sm text-ink-2">{copy.intro}</p>
      {rows && rows.length > 0 ? (
        <ul className="mt-3 divide-y divide-line rounded-sm border border-line">
          {rows.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-body-sm font-medium text-ink">{p.name || copy.fallbackName}</p>
                <p className="text-caption text-ink-3">{copy.added(new Date(p.createdAt))}</p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                loading={busy === p.id}
                disabled={busy !== null}
                aria-label={copy.removeLabel(p.name || "")}
                onClick={async () => {
                  if (!window.confirm(copy.confirmRemove)) return;
                  setBusy(p.id);
                  setError(null);
                  try {
                    await deletePasskey(apiUrl, p.id);
                    await refresh();
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {copy.remove}
              </Button>
            </li>
          ))}
        </ul>
      ) : rows ? (
        <p className="mt-3 text-body-sm text-ink-3">{copy.none}</p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-sm bg-danger-subtle px-3 py-2 text-body-sm text-danger"
        >
          {error}
        </p>
      ) : null}
      <Button
        variant="secondary"
        size="sm"
        className="mt-3"
        loading={busy === "add"}
        disabled={busy !== null}
        onClick={async () => {
          setBusy("add");
          setError(null);
          try {
            const msg = await addPasskey(apiUrl);
            if (msg) setError(msg);
            await refresh();
          } catch {
            setError(copy.addFailed);
          } finally {
            setBusy(null);
          }
        }}
      >
        {copy.add}
      </Button>
    </section>
  );
}
