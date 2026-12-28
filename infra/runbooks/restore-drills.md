# Restore drill log

Paste the summary `infra/backup/restore-drill.sh` prints, newest first. One entry a month, plus one after any change
to the backup set-up. A missing month or a failed drill is raised with the client the same week.

### Restore drill 2026-12-26 (development rehearsal, not production)

Run against the development database with stand-ins for `age` and `rclone`, to prove the scripts before staging.

| Check | Result |
| --- | --- |
| Checksum | matches |
| Decrypt + restore | 1s |
| Users / orders / audit rows | 102 / 132 / 1917 |
| Audit chain head | head matches last row |
| Row-security policies restored | 15 |
| Corrupted file | refused (checksum mismatch) |
| Failed dump | nothing uploaded, exit 1 |
