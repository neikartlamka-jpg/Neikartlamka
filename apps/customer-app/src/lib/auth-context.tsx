import type { Me } from "@toumun/contracts";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { PasskeyOffer } from "../components/passkey-offer";
import { createClient } from "./api-client-factory";
import { signOutRemote } from "./auth-rest";
import { shouldOfferPasskey, takeJustSignedIn } from "./passkey";
import { registerForPush, unregisterPush } from "./push";
import { clearToken, getToken, setToken as persistToken } from "./session";

interface AuthApi {
  me: Me | null;
  token: string | null;
  loading: boolean;
  signIn: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setTokenState] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  /** Session token the "Sign in faster next time" offer is for (only right after a sign-in). */
  const [offerFor, setOfferFor] = useState<string | null>(null);

  const loadMe = useCallback(async (t: string | null) => {
    if (!t) {
      setMe(null);
      return;
    }
    try {
      const result = await createClient(t).account.me({});
      if (!result) {
        await clearToken();
        setTokenState(null);
        setMe(null);
        return;
      }
      setMe(result);
    } catch {
      setMe(null);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const stored = await getToken();
      if (!alive) return;
      setTokenState(stored);
      await loadMe(stored);
      if (stored) void registerForPush(stored);
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [loadMe]);

  const signIn = useCallback(
    async (t: string) => {
      await persistToken(t);
      setTokenState(t);
      await loadMe(t);
      void registerForPush(t);
      // After a phone/email/Google/Apple sign-in, once the next screen is up: offer a passkey.
      if (takeJustSignedIn())
        void shouldOfferPasskey().then((ok) => {
          if (ok) setTimeout(() => setOfferFor(t), 800);
        });
    },
    [loadMe],
  );

  const signOut = useCallback(async () => {
    if (token) {
      await unregisterPush(token);
      await signOutRemote(token);
    }
    await clearToken();
    setTokenState(null);
    setMe(null);
    setOfferFor(null);
  }, [token]);

  const refresh = useCallback(() => loadMe(token), [token, loadMe]);

  return (
    <AuthContext value={{ me, token, loading, signIn, signOut, refresh }}>
      {children}
      {/* Waits while the updated-terms step (ConsentHost) is open: one sheet at a time. */}
      <PasskeyOffer
        token={offerFor}
        visible={offerFor !== null && offerFor === token && Boolean(me) && !me?.consentRequired}
        onClose={() => setOfferFor(null)}
      />
    </AuthContext>
  );
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
