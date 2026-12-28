"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/*
 * Sign-in helpers shared by the shop and seller websites:
 *  - useTurnstile: Cloudflare's invisible check, run just before an OTP is sent or an email account is
 *    created (the API refuses those without a token once TURNSTILE_* is set). With no site key it does nothing.
 *  - useWebOtp: Chrome on Android reads the code from the SMS and fills it in (WebOTP API). The SMS must end
 *    with "@<site domain> #<code>" (the DLT template, set up with MSG91).
 */

interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  execute: (id: string) => void;
  reset: (id: string) => void;
  remove: (id: string) => void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile didn't load"));
    s.onerror = () => {
      loading = null;
      reject(new Error("Turnstile didn't load"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Returns `getToken()` (resolves to undefined when Turnstile is off) and `mount`, a callback ref for an empty element the
 * widget lives in (it only shows itself when Cloudflare needs the person to click).
 */
export function useTurnstile(siteKey: string | null | undefined) {
  // A callback ref (state), so the widget follows the element if it is re-mounted.
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const widget = useRef<{ id: string; api: TurnstileApi } | null>(null);
  const pending = useRef<{ resolve: (t: string) => void; reject: (e: Error) => void } | null>(null);

  useEffect(() => {
    if (!siteKey) return;
    let alive = true;
    loadTurnstile()
      .then((api) => {
        if (!alive || !host) return;
        const id = api.render(host, {
          sitekey: siteKey,
          execution: "execute",
          appearance: "interaction-only",
          callback: (token: string) => {
            pending.current?.resolve(token);
            pending.current = null;
          },
          "error-callback": () => {
            pending.current?.reject(
              new Error("We couldn't check this browser. Please reload the page and try again."),
            );
            pending.current = null;
          },
        });
        widget.current = { id, api };
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [siteKey, host]);

  const getToken = useCallback(async (): Promise<string | undefined> => {
    if (!siteKey) return undefined;
    // Give the script a moment if the person was very quick.
    for (let i = 0; i < 50 && !widget.current; i++) await new Promise((r) => setTimeout(r, 100));
    const w = widget.current;
    if (!w)
      throw new Error("We couldn't check this browser. Please reload the page and try again.");
    w.api.reset(w.id);
    return new Promise<string>((resolve, reject) => {
      pending.current = { resolve, reject };
      w.api.execute(w.id);
    });
  }, [siteKey]);

  return { getToken, mount: setHost };
}

interface OtpCredential extends Credential {
  code: string;
}

/** While `active`, asks the browser for the SMS code (Chrome on Android); calls `onCode` with it. */
export function useWebOtp(active: boolean, onCode: (code: string) => void) {
  const latest = useRef(onCode);
  useEffect(() => {
    latest.current = onCode;
  });
  useEffect(() => {
    if (!active || typeof window === "undefined" || !("OTPCredential" in window)) return;
    const ctrl = new AbortController();
    navigator.credentials
      .get({ otp: { transport: ["sms"] }, signal: ctrl.signal } as CredentialRequestOptions)
      .then((cred) => {
        const code = (cred as OtpCredential | null)?.code;
        if (code && /^\d{6}$/.test(code)) latest.current(code);
      })
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [active]);
}
