import { useState } from "react";
import { Platform } from "react-native";
import { Button, Notice, Sheet, Text } from "@toumun/ui-native";
import { useAppT as useT } from "@toumun/i18n/app";
import { createPasskey, PasskeyError, snoozePasskeyOffer } from "../lib/passkey";

/*
 * "Sign in faster next time" (phase1plan.md: passkey offered after the first sign-in). Shown once by the auth
 * context right after a phone, email, Google or Apple sign-in, only when passkeys are set up (lib/passkey.ts).
 * "Not now" or closing it waits 30 days; a passkey on this phone stops it for good.
 */
export function PasskeyOffer({
  token,
  visible,
  onClose,
}: {
  token: string | null;
  visible: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const ios = Platform.OS === "ios";

  const finish = () => {
    setError(null);
    setDone(false);
    onClose();
  };
  const notNow = () => {
    if (!done) void snoozePasskeyOffer();
    finish();
  };

  async function setUp() {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (await createPasskey(token)) setDone(true);
    } catch (e) {
      setError(e instanceof PasskeyError ? e.message : t("app.passkey.setupFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      title={done ? t("app.passkey.allSet") : t("app.passkey.offerTitle")}
      onClose={notNow}
      footer={
        done ? (
          <Button title={t("app.passkey.done")} onPress={finish} full />
        ) : (
          <>
            <Button
              title={t("app.passkey.setUp")}
              onPress={() => void setUp()}
              loading={busy}
              full
            />
            <Button
              title={t("app.passkey.notNow")}
              variant="ghost"
              onPress={notNow}
              disabled={busy}
              full
            />
          </>
        )
      }
    >
      {done ? (
        <Text variant="body" tone="ink2">
          {t(ios ? "app.passkey.doneBodyIos" : "app.passkey.doneBodyAndroid")}
        </Text>
      ) : (
        <>
          <Text variant="body" tone="ink2">
            {t(ios ? "app.passkey.offerBodyIos" : "app.passkey.offerBodyAndroid")}
          </Text>
          <Text variant="bodySm" tone="ink3">
            {t("app.passkey.private")}
          </Text>
        </>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </Sheet>
  );
}
