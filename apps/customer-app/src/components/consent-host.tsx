import { createClient } from "../lib/api-client-factory";
import { useAuth } from "../lib/auth-context";
import { openLegal } from "../lib/legal";
import { ConsentGate } from "./auth-flow";

/**
 * Asks a signed-in person to agree again when the Terms of Use or Privacy Notice changed since they last did
 * (or an older account never recorded it). Covers every way in: phone, Google, Apple, email, passkey.
 */
export function ConsentHost() {
  const { me, token, refresh, signOut } = useAuth();
  return (
    <ConsentGate
      visible={Boolean(me?.consentRequired && token)}
      openLegal={openLegal}
      onSignOut={() => void signOut()}
      onAgree={async ({ marketing }) => {
        const api = createClient(token);
        await api.account.acceptConsent({ channel: "app" });
        if (marketing) await api.account.setMarketing({ optIn: true });
        await refresh();
      }}
    />
  );
}
