# Tabletop exercise: a data breach, end to end

A 60–90 minute practice run with the client, before launch and then once a year. Nothing is touched in production:
we talk through what each person would do, using the real runbooks, and time it. The goal is to find gaps (a
missing phone number, a step nobody owns, a template that doesn't fit) while it costs nothing.

**People:** the client's owner (incident lead), whoever handles customer care, the grievance officer, our technical
lead (facilitator). **Bring:** printed [README.md](README.md) contacts page, [data-breach.md](data-breach.md),
[compromised-staff.md](compromised-staff.md), a clock everyone can see.

## The scenario (read out one part at a time; don't show the next part early)

**Part 1, Tuesday 21:40.** The admin bell shows: "Ravi (support) exported 6 files in an hour (up to 18,400 rows)".
A minute later: "Ravi signed in to the admin panel from a new device: Firefox on Windows". Ravi's shift ended at 18:00.

> Ask: who sees this first? Who do they call? What do they do in the first 15 minutes? *(Expected: call Ravi on his
> known number; Staff → Ravi → Sign out everywhere → Deactivate; note the time; start the incident note.)*

**Part 2, 22:05.** Ravi answers: he lost his phone on the bus this afternoon. His password was saved in the phone's
browser, and the authenticator app was on it too.

> Ask: is this a personal-data breach? When did we "become aware"? Which clocks start, and when do they run out?
> *(Expected: yes, likely; aware at 21:40; client told at once (we're the processor), CERT-In by 03:40, people and
> the Board without delay, Board's detailed report by 21:40 Friday.)*

**Part 3, 22:30.** The audit log shows the six exports: customer list with phone numbers and addresses (18,400
rows), two order exports, three product exports. They were downloaded from an address in another state.

> Ask: what goes in the CERT-In report right now, knowing only this? Fill in the template together. Who signs and
> sends it? From which mailbox? *(Time this step.)*

**Part 4, Wednesday 10:00.** A customer calls care: she got a call from "NEIKart" asking for an OTP to "confirm a
refund". Two more calls like it by noon.

> Ask: do we tell all 18,400 customers now, or wait for the full picture? By what channel? Fill in the message to
> affected people. Who approves the wording? What do care staff say on the phone? *(Expected: now, by SMS + e-mail;
> the SMS budget and kill switch matter here: check the daily cap allows it.)*

**Part 5, Wednesday 15:00.** A local news site asks for comment.

> Ask: who speaks? What do we say and not say? *(Expected: the owner; facts only, what we've done, what customers
> should do; no blame, no guesses.)*

**Part 6, Friday.** The detailed report to the Board is due tonight.

> Ask: who writes it, from what records? Walk through the template. What did we change so this can't happen the
> same way again? *(Possible answers: passkeys instead of authenticator codes for staff, export limits per role,
> Cloudflare Access device rules for the admin panel.)*

## Score it

| Question | Yes / no / notes |
| --- | --- |
| Everyone knew who to call, and had the number | |
| Sign out + deactivate done within 15 minutes | |
| The "aware" time was written down | |
| CERT-In report drafted within the time it took (target under 1 hour) | |
| Customer message agreed, channel and sender clear | |
| Someone owned each of the 4 deadlines | |
| Runbook steps that were unclear or wrong (list) | |

Fix every "no" and every unclear step in the runbooks within two weeks, and note the date of the exercise here.

| Date | People | Main findings |
| --- | --- | --- |
| | | |
