/**
 * The "just signed in" flag behind the passkey offer card. Kept apart from passkey.tsx so a layout can
 * check it without loading the offer card or the passkey client.
 */
export const JUST_SIGNED_IN_KEY = "neikart.passkeyOffer.justSignedIn";

/** Call right after a successful phone, email or Google sign-in: the offer card shows once on the next page. */
export function markJustSignedIn() {
  try {
    sessionStorage.setItem(JUST_SIGNED_IN_KEY, "1");
  } catch {
    /* storage blocked: no offer, nothing breaks */
  }
}

/** True while the flag is set (the offer card itself clears it). False on the server and where storage is blocked. */
export function hasJustSignedIn(): boolean {
  try {
    return typeof window !== "undefined" && sessionStorage.getItem(JUST_SIGNED_IN_KEY) === "1";
  } catch {
    return false;
  }
}
