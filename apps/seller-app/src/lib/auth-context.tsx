import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { ApiClient } from "@toumun/api-client";
import type { Me } from "@toumun/contracts";
import { PasskeyOffer } from "../components/passkey-offer";
import { createClient, signOutRequest } from "./api";
import { cachedMe, forgetMe, isNetworkError, saveMe } from "./network";
import { shouldOfferPasskey, takeJustSignedIn } from "./passkey";
import { registerForPush, unregisterPush } from "./push";
import { clearStoredToken, getStoredToken, storeToken } from "./session";

interface AuthState {
  token: string | null;
  me: Me | null;
  loading: boolean;
  api: ApiClient;
  signIn: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  /** Session token the "Sign in faster next time" offer is for (only right after a sign-in). */
  const [offerFor, setOfferFor] = useState<string | null>(null);

  const api = useMemo(() => createClient(token), [token]);

  const loadMe = useCallback(async (client: ApiClient) => {
    try {
      return await client.account.me({});
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = await getStoredToken();
      if (!stored) {
        if (!cancelled) setLoading(false);
        return;
      }
      const client = createClient(stored);
      // No signal on launch: stay signed in with the saved account instead of signing the rider out.
      let person: Me | null;
      try {
        person = await client.account.me({});
        saveMe(person);
      } catch (e) {
        person = isNetworkError(e) ? await cachedMe() : null;
      }
      if (cancelled) return;
      if (!person) {
        await clearStoredToken();
        setToken(null);
        setMe(null);
      } else {
        setToken(stored);
        setMe(person);
        void registerForPush(stored);
      }
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // Runs once on mount; token changes afterwards go through signIn/signOut.
  }, []);

  const signIn = useCallback(
    async (newToken: string) => {
      await storeToken(newToken);
      const client = createClient(newToken);
      const person = await loadMe(client);
      saveMe(person);
      setToken(newToken);
      setMe(person);
      void registerForPush(newToken);
      // After a phone/email/Google/Apple sign-in, once the next screen is up: offer a passkey.
      if (takeJustSignedIn())
        void shouldOfferPasskey().then((ok) => {
          if (ok) setTimeout(() => setOfferFor(newToken), 800);
        });
    },
    [loadMe],
  );

  const signOut = useCallback(async () => {
    if (token) {
      await unregisterPush(token);
      await signOutRequest(token);
    }
    await clearStoredToken();
    await forgetMe();
    setToken(null);
    setMe(null);
    setOfferFor(null);
  }, [token]);

  const refresh = useCallback(async () => {
    if (!token) return;
    const person = await loadMe(createClient(token));
    setMe(person);
  }, [token, loadMe]);

  const value = useMemo<AuthState>(
    () => ({ token, me, loading, api, signIn, signOut, refresh }),
    [token, me, loading, api, signIn, signOut, refresh],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {/* Waits while the updated-terms step (ConsentHost) is open: one sheet at a time. */}
      <PasskeyOffer
        token={offerFor}
        visible={offerFor !== null && offerFor === token && Boolean(me) && !me?.consentRequired}
        onClose={() => setOfferFor(null)}
      />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
