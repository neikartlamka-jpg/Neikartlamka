"use client";

import { useEffect, useState } from "react";
import { API_URL } from "./client-api";

/** Which sign-in methods the API has switched on (GET /auth/options). */
export interface AuthOptions {
  google: boolean;
  apple: boolean;
  /** Cloudflare Turnstile site key; null while Turnstile is off. */
  turnstileSiteKey: string | null;
}

const OFF: AuthOptions = { google: false, apple: false, turnstileSiteKey: null };
let cached: Promise<AuthOptions> | null = null;

export function fetchAuthOptions(): Promise<AuthOptions> {
  cached ??= fetch(`${API_URL}/auth/options`)
    .then((r) => r.json() as Promise<Partial<AuthOptions>>)
    .then((o) => ({
      google: Boolean(o.google),
      apple: Boolean(o.apple),
      turnstileSiteKey: o.turnstileSiteKey ?? null,
    }))
    .catch(() => {
      cached = null;
      return OFF;
    });
  return cached;
}

/** Client components: the options once loaded (everything off until then). */
export function useAuthOptions(): AuthOptions {
  const [opts, setOpts] = useState<AuthOptions>(OFF);
  useEffect(() => {
    let alive = true;
    void fetchAuthOptions().then((o) => {
      if (alive) setOpts(o);
    });
    return () => {
      alive = false;
    };
  }, []);
  return opts;
}
