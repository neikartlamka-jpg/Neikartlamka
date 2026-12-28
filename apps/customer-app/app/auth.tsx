import { useEffect } from "react";
import { router } from "expo-router";
import { Loading } from "@toumun/ui-native";
import { useAppT as useT } from "@toumun/i18n/app";

/**
 * toumun://auth is where Google sign-in returns. The browser session hands that link to the sign-in
 * screen directly; if the system also opens it as a route, step back to where the person was.
 */
export default function AuthReturn() {
  const t = useT();
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, []);
  return <Loading label={t("app.auth.signingIn")} />;
}
