# Audit anchors (write-once copies of the audit chain)

Every admin action is written to `audit_logs` with a hash chain: each entry includes the hash of the one before.
Every hour the worker writes the chain's newest position (sequence number and hash) to a **write-once bucket** in
R2 and to the insert-only `audit_anchors` table (`apps/api/src/lib/audit-anchor.ts`). Someone with full database
access could rewrite the log and its chain; they can't rewrite anchors that already sit in a locked bucket, so the
check catches it.

## Set-up (once, before launch)

1. In the client's Cloudflare account: R2 → create bucket `neikart-audit` (location hint: Asia-Pacific).
2. Bucket → Settings → **Bucket lock rules**: add a rule for all objects, retention **400 days**. From then on no
   one (not the client, not us, not a stolen API key) can delete or overwrite an anchor for 400 days.
3. Give the API's R2 token write access to this bucket; set `S3_AUDIT_BUCKET=neikart-audit` (deploy.yml, `env.clear`).
4. After an hour, check: admin → Audit log → **Check the log is intact** says "Intact" and the bucket has an object
   under `audit-anchors/production/`.

## When the check reports a problem

The check re-computes every hash and compares the chain with each anchor (the copy in the table and the one in the
bucket). A problem means at least one of:

- an audit entry was changed, removed or reordered after it was written;
- the anchor table or the database was restored from an older backup (expected after a restore: anchors written
  after the backup point have no matching entries; note it in the restore record);
- the bucket object is missing or doesn't match.

Steps:
1. Don't change anything in the database. Note the entry number the check reports.
2. If there was no restore: treat it as possible insider tampering. Follow [compromised-staff.md](compromised-staff.md)
   for anyone with database access, and [data-breach.md](data-breach.md) if personal data could be involved.
3. Compare the entries around that number with the latest database backup from before it (restore it with
   `infra/backup/restore-drill.sh` and look there). The difference shows what was changed.
4. Record findings in the incident note; keep the bucket objects (they can't be deleted anyway).
