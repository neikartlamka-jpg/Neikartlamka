import { useState } from "react";
import { Platform } from "react-native";
import { Button, Notice, Sheet, Text } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const how =
    Platform.OS === "ios"
      ? ts("seller.account.passkey.howIos")
      : ts("seller.account.passkey.howAndroid");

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
      setError(e instanceof PasskeyError ? e.message : ts("seller.account.passkey.setUpFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      visible={visible}
      title={
        done ? ts("seller.account.passkey.doneTitle") : ts("seller.account.passkey.offerTitle")
      }
      onClose={notNow}
      footer={
        done ? (
          <Button title={ts("seller.common.done")} onPress={finish} full />
        ) : (
          <>
            <Button
              title={ts("seller.account.passkey.setUp")}
              onPress={() => void setUp()}
              loading={busy}
              full
            />
            <Button
              title={ts("seller.common.notNow")}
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
          {ts("seller.account.passkey.doneBody", { how })}
        </Text>
      ) : (
        <>
          <Text variant="body" tone="ink2">
            {ts("seller.account.passkey.offerBody", { how })}
          </Text>
          <Text variant="bodySm" tone="ink3">
            {ts("seller.account.passkey.privacy")}
          </Text>
        </>
      )}
      {error ? <Notice tone="danger">{error}</Notice> : null}
    </Sheet>
  );
}
