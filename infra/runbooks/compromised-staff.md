# Compromised staff account

**Signs:** alert "N failed staff sign-ins in 15 minutes" or "<name> signed in to the admin panel from a new device";
a staff laptop or phone lost or stolen; a staff member leaves on bad terms; actions in the audit log nobody owns.

## First 15 minutes

1. **Call the staff member** (on the number you already have). Did they just sign in from a new device?
2. If not them, or you can't reach them and the signs are strong:
   - admin → **Staff** → the person → **Sign out everywhere** (ends every admin session now), then
   - **Deactivate** (they can't sign in until reactivated). Deactivating the owner isn't possible here: if the
     owner's account is the one affected, the technical lead resets it from the server (below).
3. Failed sign-ins only (nobody got in): nothing to undo. Each address and account is locked after 5 tries for
   15 minutes. Check the audit log for which accounts were targeted and tell those people.

## Then

4. Admin → **Audit log**, filter by the person, from the first suspicious sign-in: list every change (refunds,
   payouts, settings, exports, staff added). Exports are the most serious: see [data-breach.md](data-breach.md).
5. Undo what you can: reverse adjustments, cancel unpaid payout runs, remove staff they added, put settings back.
6. If money moved: Money → Payouts and Refunds, compare with Cashfree's dashboard; see [payment-mismatch.md](payment-mismatch.md).
7. Before reactivating: **Reset authenticator** for them (they set it up again at next sign-in), they choose a new
   password, and they remove the old device from their passkeys.

## The owner's account

The owner's e-mail and password hash are set in the server's secrets (`ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`). To lock
it out and reset: make a new hash (`pnpm --filter @toumun/api admin:hash`), update the Kamal secret, deploy the API.
Then the owner signs in and sets up the authenticator again (Settings → Security).

## A staff member leaves

Same day: Deactivate in admin → Staff. Remove them from Cloudflare Access, GitHub, the password manager and any
provider dashboard (Cashfree, MSG91, Hostinger, Cloudflare). If they knew any secrets, follow
[leaked-secret.md](leaked-secret.md) for each one.
