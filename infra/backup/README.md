# Database backups

Encrypted on the server, off-site in Cloudflare R2, restore-tested every month (phase3plan.md section 8).

| What | Where |
| --- | --- |
| Backup | `backup.sh`, daily 02:30 IST from `neikart-backup.timer` |
| Encryption | [age](https://age-encryption.org) to the client's public key; the private key never touches the server |
| Off-site copy | R2 bucket `neikart-backups`: `db/daily/` (kept 35 days), `db/monthly/` (kept 13 months) |
| Tamper protection | R2 bucket lock rules: `db/daily/` 35 days, `db/monthly/` 400 days. Nobody, us included, can delete a locked object early |
| Restore drill | `restore-drill.sh`, first Monday of the month, by the key holder. Results go in `infra/runbooks/restore-drills.md` |
| Real restore | `infra/runbooks/restore-from-backup.md` |

Photos and seller papers already live in R2 (versioned buckets), and the audit anchors in their own write-once bucket,
so the database dump is the only thing this has to cover. Valkey holds only short-lived counters and is not backed up.

## One-time set-up (the client and us, together)

1. **Key pair, made by the client on their own computer:** `age-keygen -o neikart-backup-key.txt`. Print the file and
   keep it in the safe, and store a copy in the client's password manager. The line starting `# public key: age1…`
   goes to the server as `/etc/neikart/backup-recipients.txt`. Add a second recipient (a backup key held by a second
   person) on its own line so losing one key doesn't lose every backup.
2. **R2:** create the bucket `neikart-backups` in the client's Cloudflare account (jurisdiction: none needed; data is
   encrypted). Add bucket lock rules (prefix `db/daily/` 35 days, `db/monthly/` 400 days) and lifecycle rules that
   delete after 36 and 401 days. Make an R2 API token limited to Object Read & Write on this bucket.
3. **Server:** `apt install age rclone`, copy `backup.env.example` to `/etc/neikart/backup.env` (chmod 600) and fill
   it, copy the repo's `infra/` to `/opt/neikart/infra/`, then:
   ```sh
   cp /opt/neikart/infra/backup/neikart-backup.{service,timer} /etc/systemd/system/
   systemctl daemon-reload && systemctl enable --now neikart-backup.timer
   systemctl start neikart-backup.service && journalctl -u neikart-backup -n 20   # first backup now
   ```
4. **First drill** the same day: `AGE_IDENTITY=… R2_BUCKET=neikart-backups infra/backup/restore-drill.sh` on the
   key holder's computer (needs docker, age, rclone with the same R2 env as above, read-only token is enough).

## Tested

Both scripts were run end to end against the development database, with stand-ins for `age` and `rclone` only:
backup, upload with checksum, download, checksum check, restore into a throwaway container, sanity checks (row
counts, audit chain head, row-security policies). A corrupted file fails the checksum, and a failed dump uploads
nothing and exits non-zero (so the heartbeat reports a failure).
