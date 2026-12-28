# Data breach

A personal-data breach is any unauthorised access to, or loss, change or disclosure of, personal data: a leaked
export, a stolen staff laptop with customer lists, a database exposed, a staff member misusing access, a bug that
showed one customer another's address.

**Start the clocks when we become aware**, not when it is confirmed:

| Who | Deadline | Law |
| --- | --- | --- |
| Us (processor) → the client | Within 24 hours | Service agreement, data-privacy annex |
| CERT-In | **Within 6 hours** of noticing | CERT-In directions, 28 April 2022 (section 70B, IT Act) |
| Affected people | Without delay | DPDP Rules 2025, rule 7 |
| Data Protection Board | Without delay; **detailed report within 72 hours** | DPDP Rules 2025, rule 7 |

The client is the Data Fiduciary and sends the DPDP notices; we prepare them. CERT-In can be told by either; the
client signs. A short, partly-known report on time is better than a complete one late: send what you know and say
more will follow.

## First hour: contain

1. Write down the time you noticed and how. Open the incident note.
2. Stop it getting worse, without destroying evidence:
   - a staff account: [compromised-staff.md](compromised-staff.md) (sign out everywhere, deactivate);
   - a leaked key: [leaked-secret.md](leaked-secret.md);
   - a bug showing data: switch the feature off (admin → Settings → Feature flags, where it has a flag) or roll
     back to the previous version (`kamal rollback <version> -c infra/kamal/deploy.yml`);
   - an exposed server or bucket: close it (firewall, bucket access), but don't wipe it.
3. Keep evidence: export the audit log for the period (admin → Audit log → Export), copy server logs
   (`journalctl --since … > incident-logs.txt`), screenshot what you saw. Don't edit or delete records.

## Within 6 hours: CERT-In

4. Send the report below to **incident@cert-in.org.in** (form at cert-in.org.in → Report incident; phone
   1800-11-4949). Keep the reply.

## Find out the scope (hours 1–48)

5. Whose data, which fields, how many people, from when to when. Sources: audit log (who viewed or exported what,
   with time and address), exports list (Reports), server and Cloudflare logs, Sentry.
6. Decide the risk to people: phone numbers and addresses (fraud calls, physical risk), order history, KYC papers
   (identity theft: highest), payment data (we hold only last-4 digits and provider references: card numbers never
   reach us).

## Tell people and the Board

7. **Affected people, without delay:** in plain language, by SMS + e-mail (or in-app), template below. Don't wait for
   the full scope if the risk to them is real.
8. **The Board, without delay:** first notice with what is known. **Within 72 hours:** the detailed report (template
   below), through the Board's online process.
9. Keep a list of everyone told, when and how (the Board asks for it).

## Afterwards

10. Fix the cause, then the write-up: timeline, scope, cause, what changed. Keep it with the incident note for at
    least a year. Review it with the client.

---

## Template: CERT-In report (within 6 hours)

> **Subject:** Incident report: NEIKart (`<legal entity name>`): personal data breach
>
> Organisation: `<legal entity>`, `<address>`, `<website>`. Contact: `<name, role, phone, e-mail>`.
> Time noticed: `<date, time IST>`. Time of incident (if known): `<…>`.
> Type: data breach / unauthorised access (`<pick>`).
> Systems affected: `<e.g. e-commerce web application, database server hosted at Hostinger, Mumbai>`.
> What happened (known so far): `<2–5 sentences>`.
> Data affected (known so far): `<categories, approximate number of people>`.
> Actions taken: `<contained how, when>`.
> Indicators: `<IP addresses, accounts, files: if known>`.
> We will send updates as we learn more.

## Template: message to affected people

> **NEIKart: about your account information**
>
> On `<date>` we found that `<what happened, in one plain sentence>`. This may have included your `<name / phone
> number / delivery address / order history>`. It did **not** include `<card numbers / passwords / …>`.
>
> What we have done: `<stopped it / reset access / fixed the problem>`.
>
> What you can do: be careful with calls or messages claiming to be from NEIKart or a shop; we never ask for an OTP,
> PIN or password. `<Other specific steps.>`
>
> Questions: our grievance officer, `<name>`, `<e-mail>`, `<phone>`. We're sorry this happened.

## Template: Data Protection Board, detailed report (within 72 hours)

1. **Data Fiduciary:** `<legal entity, address, contact person>`.
2. **Breach:** nature, extent, timing and location; how and when it was discovered.
3. **Facts and circumstances:** timeline; the reasons for the breach (cause, as far as known).
4. **Personal data affected:** categories, number of people, whether children (accounts are 18+ only).
5. **Likely consequences** for the people affected.
6. **Measures taken** to limit the harm, and further measures planned.
7. **Person responsible**, if identified, and findings.
8. **Remedial steps** to prevent it happening again.
9. **Notices to people:** when, how, how many (copy of the message attached).
