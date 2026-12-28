# SMS pumping

**What it is:** bots ask for sign-in codes to many numbers (often consecutive ones, often abroad or in premium
ranges) so that a crooked carrier earns from the SMS we pay for. Nobody's account is at risk; our money is.

**Signs:** alert "SMS codes: N in an hour for numbers starting +91XXXXX", "unusual SMS volume", "SMS spend is at 80%
of today's limit" or "today's SMS budget is used up"; MSG91 balance dropping fast; many codes sent, few sign-ins
(admin Dashboard → Sign-ins).

## First 10 minutes

1. Admin panel → **Notifications → Alerts → SMS safety**.
2. If the alert names a range (e.g. `+9170000`): add it under **Blocked number ranges**, save with a reason. Numbers
   in that range get no SMS at all (except delivery codes for parcels already on the way).
3. If it's many ranges or you can't tell: switch on **Pause sign-in codes by SMS**. People can still sign in with
   email or Google; the sign-in screen tells them. Leave security codes and order SMS running unless they are also
   being abused.
4. Changes reach every server within 15 seconds. Watch the SMS count fall in MSG91's report.

## Then

5. Cloudflare → Security → Events: find where the requests come from. Add a WAF rule to challenge (not block) the
   `/api/auth/phone-number/send-otp` path for the countries or networks involved.
6. Check Turnstile is on for the website (it is when `TURNSTILE_SECRET_KEY` is set). Apps send an install id; many
   codes from one install are already limited.
7. Ask MSG91 to block international and premium routes on the account if they aren't already.

## Recover

8. When requests are back to normal for an hour, turn the pause off and unblock the ranges (save with a reason).
   Keep a range blocked if it's clearly not Indian mobile customers.
9. Note the cost in the incident write-up. If the daily cap (`SMS_DAILY_CAP_RUPEES`) was too high or too low, change it.

Limits that already apply all the time: per number 1 code / 30 s, 3 / 10 min, 5 / day; per app install 5 / 10 min;
per address 20 / 15 min; Turnstile on the website; a daily spend cap past which only sign-in, security and delivery
codes go out (`apps/api/src/lib/otp-guard.ts`, `sms-budget.ts`, `sms-safety.ts`).
