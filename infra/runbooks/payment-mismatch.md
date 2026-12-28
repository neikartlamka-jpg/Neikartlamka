# Payment mismatch, forged webhooks, unusual refunds

**Signs:** alert "N new payment mismatches" (hourly reconciliation against Cashfree), "N Cashfree webhooks with a
bad signature", "<shop>: N refunds on M orders this week"; a customer says they paid but the order shows unpaid; a
shop says a payout is missing.

## Mismatch found by reconciliation

1. Admin → **Money → Reconciliation**. Each open item says what differs: missing in our books, missing at Cashfree,
   or a different amount, with the Cashfree reference.
2. Look the reference up in the Cashfree dashboard (Transactions, Refunds or Payouts).
   - **Paid at Cashfree, unpaid here** (a webhook was lost, or the order was cancelled before the payment landed):
     nothing marks it paid by itself. Call the customer: refund the payment from the Cashfree dashboard (and place
     the order again with them if they still want it), then resolve the item with a note.
   - **Here but not at Cashfree:** never ship it. Check whether the payment page was faked (see below), cancel the
     order, resolve with a note.
   - **Amounts differ:** don't ship; call the customer; refund the difference or cancel.
3. Resolve each item with what you did. **Don't approve a payout run for a shop while it has open items**: hold
   that shop (Money → Payouts → the shop → Holds) until they're resolved.

## Forged or rejected webhooks

4. A few bad signatures after a secret change at Cashfree means the secret here is stale: follow the webhook part of
   [leaked-secret.md](leaked-secret.md) (`CASHFREE_WEBHOOK_SECRET` + `_PREVIOUS`).
5. Otherwise someone is sending fake "payment succeeded" calls. They are rejected (nothing changes without a valid
   signature, and amounts are always checked against Cashfree's own order). Note the sending addresses from the
   server log (`kamal app logs | grep webhooks`) and block them in Cloudflare → Security → WAF.

## Unusual refunds for one shop

6. Admin → the shop → Orders and **Refunds**: who approved each refund (audit log), to which payment.
7. Refunds above the approval limit already need a second person. If the pattern looks like abuse (by staff, or
   the shop refunding orders that were delivered), hold the shop's payouts (Money → Payouts → the shop → Holds →
   Whole shop) and follow [compromised-staff.md](compromised-staff.md) if staff are involved.

## Payout missing

8. Money → Payouts → the run → the shop's line: status and Cashfree transfer id. Check it in Cashfree Payouts.
   Failed transfers come back to the balance; mark them failed and they go into the next run.
