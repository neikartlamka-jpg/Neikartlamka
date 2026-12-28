# Account takeover (customer or shop)

**Signs:** a customer or shop owner reports orders, address changes or a payout-account change they didn't make;
they got a "new sign-in" e-mail they don't recognise; alert "<shop> changed its payout account".

## First 15 minutes

1. **Confirm who you are talking to.** Call back on the phone number already on the account (or the one in the
   shop's KYC papers). Never act on a number, e-mail or WhatsApp sent in the complaint itself.
2. **Sign them out everywhere:** admin → Customers → the account → **Sign out everywhere** (for a shop owner, the
   owner's customer record). This ends every session and app login at once.
3. **For a shop, freeze the money:** admin → Money → Payouts → the shop → **Holds** → **Whole shop**, with the
   reason. A payout account changed in the last 48 hours is already held by the cooldown; the hold keeps it held
   while you check.
4. If orders were placed fraudulently: cancel those not yet shipped (admin → Orders), and note the order numbers.

## Then

5. Look at what happened: admin → Audit log, filter by the account; the shop's Staff page (was someone added?);
   the account's sessions and devices (sign-in times, places, devices).
6. Payout account: if the change wasn't theirs, keep the hold. Once the owner is back in control of their account,
   they enter their real payout account again in the seller app or website (this asks for a security code and starts
   a fresh 48-hour cooldown).
7. Ask the owner to: set a new password (if they use one), turn on the authenticator app for the shop, check their
   e-mail account's security (most takeovers start with the e-mail or the SIM).
8. SIM swap suspected (phone number taken over at the carrier): change the account's phone only after checking
   identity in person or with KYC papers; security codes then go to the new number.

## Recover and afterwards

9. Lift the payout hold once the owner has confirmed the payout account by phone.
10. Money lost (fraudulent COD orders, a payout sent to the wrong account): record each case in the incident note;
    Cashfree support can sometimes recall a payout sent within the last few hours.
11. If someone else's personal data was seen (addresses, phone numbers of the shop's customers), go to
    [data-breach.md](data-breach.md): it may need reporting.

Already in place: new-device sign-in e-mails, security codes for changing phone, e-mail, password or payout
account, 48-hour payout cooldown after a change, rate limits on codes and sign-ins.
