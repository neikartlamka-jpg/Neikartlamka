import { useEffect, useRef, type ComponentRef } from "react";
import { Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import type * as OtpAutofill from "expo-otp-autofill";
import { Text } from "./text";
import { color, radius } from "./theme";

/**
 * One-time-code entry: boxes show the digits, a single hidden input captures them (incl. SMS autofill).
 *
 * Autofill per platform (phase1plan.md "OTP fills itself in"): iOS offers the code from Messages
 * (`oneTimeCode`); Android reads it with the SMS Retriever API (no SMS permission: the SMS carries this app's
 * hash, see apps/api/src/lib/otp-sms.ts) and also keeps the `sms-otp` autofill hint; the web has its own
 * WebOTP hook. `fromSms={false}` turns the retriever off for codes that never come by SMS to this phone.
 */
export function OtpInput({
  length = 6,
  value,
  onChange,
  autoFocus,
  fromSms = true,
}: {
  length?: number;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  fromSms?: boolean;
}) {
  const ref = useRef<ComponentRef<typeof TextInput>>(null);
  const digits = Array.from({ length }, (_, i) => value[i] ?? "");
  useSmsRetriever(fromSms, length, onChange);
  return (
    <Pressable
      testID="otp-input"
      onPress={() => ref.current?.focus()}
      accessibilityRole="none"
      style={styles.wrap}
    >
      <View style={styles.row} pointerEvents="none">
        {digits.map((d, i) => (
          <View key={i} style={[styles.box, value.length === i ? styles.boxActive : null]}>
            <Text variant="h2" tabular align="center">
              {d}
            </Text>
          </View>
        ))}
      </View>
      <TextInput
        ref={ref}
        value={value}
        onChangeText={(t) => onChange(t.replace(/\D/g, "").slice(0, length))}
        keyboardType="number-pad"
        maxLength={length}
        autoFocus={autoFocus}
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        accessibilityLabel={`${length}-digit code`}
        style={styles.hidden}
      />
    </Pressable>
  );
}

/** The code in an SMS: the WebOTP line's `#123456` first, else the first run of exactly `length` digits. */
export function codeFromSms(message: string, length: number): string | null {
  const tagged = new RegExp(`#(\\d{${length}})(?!\\d)`).exec(message);
  if (tagged?.[1]) return tagged[1];
  const plain = new RegExp(`(?:^|\\D)(\\d{${length}})(?!\\d)`).exec(message);
  return plain?.[1] ?? null;
}

type Retriever = typeof OtpAutofill;

/**
 * Android only: listens (up to 5 minutes at a time, re-armed while mounted) for the sign-in SMS and fills the
 * code in. Loaded lazily so iOS, the web and app builds made before the native module was added never touch it;
 * any failure (no Google Play services, old build) just leaves typing and paste as they are.
 */
function useSmsRetriever(enabled: boolean, length: number, onCode: (code: string) => void) {
  const latest = useRef(onCode);
  useEffect(() => {
    latest.current = onCode;
  });
  useEffect(() => {
    if (!enabled || Platform.OS !== "android") return;
    let live = true;
    let mod: Retriever | null = null;
    const subs: { remove: () => void }[] = [];
    const arm = () => {
      if (live && mod) void mod.startSmsRetrieverAsync().catch(() => undefined);
    };
    void (async () => {
      try {
        mod = await import("expo-otp-autofill");
      } catch {
        return;
      }
      if (!live) return;
      subs.push(
        mod.addListener("onOtpReceived", ({ message }) => {
          const code = codeFromSms(message, length);
          if (live && code) latest.current(code);
          arm();
        }),
        // Play services gave up after 5 minutes without the SMS: listen again.
        mod.addListener("onOtpError", arm),
      );
      arm();
      // Development builds print the hash that ANDROID_SMS_APP_HASH needs (release builds have their own).
      if (__DEV__)
        void mod
          .getAppHashAsync()
          .then((h) => h && console.info(`[otp] Android SMS Retriever app hash: ${h}`))
          .catch(() => undefined);
    })();
    return () => {
      live = false;
      for (const s of subs) s.remove();
      void mod?.stopSmsRetrieverAsync().catch(() => undefined);
    };
  }, [enabled, length]);
}

const styles = StyleSheet.create({
  wrap: { position: "relative" },
  row: { flexDirection: "row", gap: 8 },
  box: {
    flex: 1,
    height: 56,
    borderWidth: 1,
    borderColor: color.control,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.surface,
  },
  boxActive: { borderColor: color.navy, borderWidth: 2 },
  hidden: { ...StyleSheet.absoluteFill, opacity: 0 },
});
