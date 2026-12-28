import { Redirect, useLocalSearchParams } from "expo-router";

/** Old route: the code step now lives on the sign-in screen. */
export default function Verify() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  return <Redirect href={{ pathname: "/(auth)/sign-in", params: next ? { next } : {} }} />;
}
