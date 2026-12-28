import { useEffect } from "react";
import { router } from "expo-router";
import { Loading } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";

/**
 * toumunseller://auth is where Google sign-in returns. The browser session hands that link to the sign-in
 * screen directly; if the system also opens it as a route, step back to where the person was.
 */
export default function AuthReturn() {
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, []);
  return <Loading label={ts("seller.auth.signingYouIn")} />;
}
