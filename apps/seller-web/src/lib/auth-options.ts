import "server-only";

export interface AuthOptions {
  google: boolean;
  /** Cloudflare Turnstile site key; null while Turnstile is switched off. */
  turnstileSiteKey: string | null;
}

/** Which sign-in methods the API has turned on (Google works only when its keys are set). */
export async function authOptions(): Promise<AuthOptions> {
  try {
    const r = await fetch(`${process.env.API_URL ?? "http://localhost:4000"}/auth/options`, {
      cache: "no-store",
    });
    const o = (await r.json()) as Partial<AuthOptions>;
    return { google: Boolean(o.google), turnstileSiteKey: o.turnstileSiteKey ?? null };
  } catch {
    return { google: false, turnstileSiteKey: null };
  }
}
