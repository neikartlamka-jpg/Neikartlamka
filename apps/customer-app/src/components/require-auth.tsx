import { Loading } from "@toumun/ui-native";
import { useAppT as useT } from "@toumun/i18n/app";
import { router } from "expo-router";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { useAuth } from "../lib/auth-context";

/** Browsing stays guest-accessible; this gate is only for screens that need a signed-in customer. */
export function RequireAuth({ next, children }: { next: string; children: ReactNode }) {
  const t = useT();
  const auth = useAuth();

  useEffect(() => {
    if (!auth.loading && !auth.token) {
      router.replace({ pathname: "/(auth)/sign-in", params: { next } });
    }
  }, [auth.loading, auth.token, next]);

  if (auth.loading || !auth.token) return <Loading label={t("app.auth.checking")} />;
  return children;
}
