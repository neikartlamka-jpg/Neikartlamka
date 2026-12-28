import { color } from "@toumun/ui-native";
import { Stack } from "expo-router";

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: color.canvas },
        headerTintColor: color.ink,
        headerShadowVisible: false,
        headerTitleStyle: { fontFamily: "IBMPlexSans_600SemiBold" },
      }}
    >
      {/* The screen carries its own title; the header only gives the back arrow. */}
      <Stack.Screen name="sign-in" options={{ title: "" }} />
      <Stack.Screen name="verify" options={{ title: "" }} />
      <Stack.Screen name="email" options={{ title: "" }} />
    </Stack>
  );
}
