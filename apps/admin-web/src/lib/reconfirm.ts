/**
 * "Confirm it's you" (phase3plan.md section 3, step-up for staff). The API answers the most sensitive actions with
 * FORBIDDEN and `data.reconfirm` when the second step is more than 5 minutes old (apps/api lib/staff-session.ts).
 * The shared fetch below then asks for a fresh authenticator code (ReconfirmDialog, mounted once in the layout) and
 * sends the same request again, so no screen needs its own handling.
 */
export const RECONFIRM_EVENT = "tb-reconfirm";
export type ReconfirmRequest = { resolve: (ok: boolean) => void };

let ready = false;
let inflight: Promise<boolean> | null = null;

/** Set by the dialog when it is mounted (without it nothing could answer, so the request just fails as before). */
export const setReconfirmReady = (on: boolean) => {
  ready = on;
};

/** Opens the dialog once, however many requests are waiting; true when the code was accepted. */
export function askReconfirm(): Promise<boolean> {
  if (typeof window === "undefined" || !ready) return Promise.resolve(false);
  inflight ??= new Promise<boolean>((resolve) => {
    window.dispatchEvent(new CustomEvent<ReconfirmRequest>(RECONFIRM_EVENT, { detail: { resolve } }));
  }).finally(() => {
    inflight = null;
  });
  return inflight;
}

type Data = { reconfirm?: unknown } | undefined;

/** fetch for the API client: on a reconfirm answer, confirm and send the same request once more. */
export async function reconfirmFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const again = input instanceof Request ? input.clone() : input;
  const res = await fetch(input, init);
  if (res.status !== 403) return res;
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { json?: { data?: Data }; data?: Data } | null;
  if (!(body?.json?.data ?? body?.data)?.reconfirm) return res;
  return (await askReconfirm()) ? fetch(again, init) : res;
}
