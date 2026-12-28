import { useAuth } from "../lib/auth-context";
import { openLegal } from "../lib/legal";
import { ConsentGate } from "./auth-flow";

/**
 * Asks a signed-in person to agree again when the Terms of Use or Privacy Notice changed since they last did
 * (or an older account never recorded it). Seller terms are accepted separately in shop onboarding.
 */
export function ConsentHost() {
  const { me, token, api, refresh, signOut } = useAuth();
  return (
    <ConsentGate
      visible={Boolean(me?.consentRequired && token)}
      openLegal={openLegal}
      onSignOut={() => void signOut()}
      onAgree={async ({ marketing }) => {
        await api.account.acceptConsent({ channel: "app" });
        if (marketing) await api.account.setMarketing({ optIn: true });
        await refresh();
      }}
    />
  );
}
