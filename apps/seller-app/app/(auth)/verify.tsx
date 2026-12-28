import { Redirect } from "expo-router";

/** Old route: the code step now lives on the sign-in screen. */
export default function Verify() {
  return <Redirect href="/(auth)/sign-in" />;
}
