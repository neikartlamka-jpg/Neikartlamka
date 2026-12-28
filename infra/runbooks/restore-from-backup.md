# Restore from backup

**When:** the database volume is lost or damaged, or data was destroyed (deleted by mistake or by an attacker) and
can't be put back another way. Backups: daily at 02:30 IST, encrypted, in R2 (infra/backup/README.md). At worst
we lose what happened since the last backup (up to a day): plan for that before you start (step 7).

**Who:** the technical lead with the client's key holder (only they can decrypt).

## Steps

1. **Stop writes:** `kamal app stop -c infra/kamal/deploy.yml` (API and worker). Put the websites in maintenance
   (Cloudflare → Rules → a custom page for `api.<domain>`), so nobody pays for an order we'd lose.
2. **Keep what's there:** if the old database still starts, rename it rather than drop it:
   `ALTER DATABASE neikart RENAME TO neikart_broken_<date>;` (as the owner, over the SSH tunnel). Then
   `CREATE DATABASE neikart OWNER neikart;` and `CREATE EXTENSION postgis;` etc. from
   `infra/postgres/init/001-extensions.sql`. If the volume is gone, `kamal accessory reboot postgres` gives an empty one.
3. **Pick the backup:** the newest one from before the damage: `rclone lsf r2:neikart-backups/db/daily/`.
4. **Practise first:** run `infra/backup/restore-drill.sh <that file>` on the key holder's computer. It proves the
   file decrypts and restores, and shows the newest order in it, before you touch production.
5. **Restore into production** from the key holder's computer, over the SSH tunnel to the database
   (`ssh -L 5432:127.0.0.1:5432 deploy@<server>`):
   ```sh
   rclone copyto r2:neikart-backups/db/daily/<file> ./<file>
   age --decrypt --identity ~/neikart-backup-key.txt ./<file> \
     | pg_restore --dbname "postgres://neikart:<owner password>@127.0.0.1:5432/neikart" --no-owner --exit-on-error
   ```
   The roles (`app_rw`, `worker`, `readonly_analytics`) live outside the database, so they are still there; if the
   whole server was rebuilt, run `infra/postgres/roles.sql` first and update the database secrets.
6. **Start:** `kamal deploy -c infra/kamal/deploy.yml` (the pre-deploy hook brings the schema up to the running
   version), then check: admin → System (database, jobs), admin → Audit log → **Check the log is intact**.
7. **Win back the gap** between the backup and the failure:
   - Payments: the hourly reconciliation lists every Cashfree payment we no longer know about (Money →
     Reconciliation). Call those customers: refund or re-create the order.
   - Orders, signups and shop changes in the gap are gone: Cashfree, MSG91 and e-mail logs show who to contact.
     Shops re-enter changes; tell them the time window.
8. Lift maintenance. Delete the renamed broken database once everything has checked out (keep it a week).

## Monthly drill

First Monday of the month: the key holder runs `infra/backup/restore-drill.sh` and pastes the summary into
[restore-drills.md](restore-drills.md). A failed drill is an incident: fix backups before anything else.
