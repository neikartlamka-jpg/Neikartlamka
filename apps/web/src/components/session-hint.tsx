"use client";

import { createContext, use, type ReactNode } from "react";

/**
 * Whether the visitor is signed in, decided on the server (from the session cookie) and shared
 * with client components. Personal features use it to skip account calls for guests, who keep
 * their history on this device instead.
 */
const SignedIn = createContext(false);

export function SessionHint({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  return <SignedIn value={signedIn}>{children}</SignedIn>;
}

export const useSignedIn = () => use(SignedIn);
