import { Redirect, useLocalSearchParams } from "expo-router";

/** Old route and the target of toumunseller://email links: the email form now lives on the sign-in screen. */
export default function EmailAuth() {
  const { verified } = useLocalSearchParams<{ verified?: string }>();
  return <Redirect href={{ pathname: "/(auth)/sign-in", params: { method: "email", ...(verified ? { verified } : {}) } }} />;
}
