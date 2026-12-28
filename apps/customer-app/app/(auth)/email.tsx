import { Redirect, useLocalSearchParams } from "expo-router";

/** Old route and the target of toumun://email links: the email form now lives on the sign-in screen. */
export default function EmailAuth() {
  const { next, verified } = useLocalSearchParams<{ next?: string; verified?: string }>();
  return <Redirect href={{ pathname: "/(auth)/sign-in", params: { method: "email", ...(next ? { next } : {}), ...(verified ? { verified } : {}) } }} />;
}
