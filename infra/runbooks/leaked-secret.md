# Leaked secret

**When:** a key, password or token was committed to git, pasted in chat, shown on a screen share, logged, or known to
someone who left. gitleaks in CI and GitHub secret scanning also raise these. **Assume it was copied.**

## Steps for every secret

1. Make the new value (below, per secret). Store it in the password manager first.
2. Update `.kamal/secrets` (or the secret store it reads from) on the deploy machine.
3. Deploy: `kamal deploy -c infra/kamal/deploy.yml` (and the web files if the secret is shared with them).
4. Revoke the old value at the provider. For webhook secrets do this only after the grace period (below).
5. Check it works (step in the table), and note it in the incident note: which secret, when rotated, by whom.
6. If the secret was committed: rotating is the fix. Rewriting git history doesn't un-leak it.

Webhook secrets can be rotated without missing a webhook: put the new value in `X` and the old one in `X_PREVIOUS`,
deploy, change it at the provider, then after 24 hours clear `X_PREVIOUS` and deploy again.

| Secret | Where to make a new one | What else happens | Check |
| --- | --- | --- | --- |
| `BETTER_AUTH_SECRET` | `openssl rand -base64 48` | Everyone is signed out; tracking links in past SMS stop working; codes in flight fail. Rotate at a quiet hour | Sign in on the website |
| `CASHFREE_SECRET_KEY` / `CASHFREE_APP_ID` | Cashfree dashboard → Developers → API keys | | A test order on staging, a refund |
| `CASHFREE_WEBHOOK_SECRET` | Cashfree dashboard → Webhooks | Use `CASHFREE_WEBHOOK_SECRET_PREVIOUS` for the change-over | Admin → System: webhooks arriving, none rejected |
| `CASHFREE_PAYOUT_CLIENT_ID` / `_SECRET` | Cashfree Payouts → Developers | Also check the payout IP allow-list there | Bank check on a test payout account |
| `DATABASE_URL`, `WORKER_DATABASE_URL` | Re-run `infra/postgres/roles.sql` (rotates both passwords) | Brief errors until the deploy finishes | `/up`, admin System page |
| `POSTGRES_PASSWORD`, `MIGRATE_DATABASE_URL` | `ALTER ROLE neikart PASSWORD '…'` as the owner | Update both secrets together | Next deploy's migration step |
| `VALKEY_URL` | Valkey has no password on the private network; if one is added, set it in the accessory and the URL | Rate-limit counters reset | Sign in |
| `MSG91_AUTH_KEY` | MSG91 → API keys | | Sign-in code arrives |
| `MSG91_WEBHOOK_SECRET` | Any random value; set the same in MSG91's delivery-report URL | Use `_PREVIOUS` for the change-over | Delivery status updates in Notifications → Log |
| `WHATSAPP_ACCESS_TOKEN` | Meta Business → System users → generate token | | WhatsApp order message |
| `WHATSAPP_APP_SECRET` | Meta app → Settings → Basic → reset secret | Use `_PREVIOUS`; the old one dies at Meta immediately, so deploy first | Delivery status updates |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | Cloudflare R2 → API tokens (one per bucket set) | Make the new token before deleting the old | Upload a product photo |
| `SMTP_URL` | ZeptoMail → SMTP / API keys | | Mailpit locally; a password reset e-mail |
| `GOOGLE_CLIENT_SECRET` | Google Cloud console → Credentials | | "Continue with Google" |
| `TURNSTILE_SECRET_KEY` | Cloudflare → Turnstile → the site → rotate | Cloudflare keeps the old one valid for a while | Website sign-in code |
| `INTERNAL_API_TOKEN` | `openssl rand -hex 32` | Shared by the API and the three websites: deploy all four together | Website loads, rate limits normal |
| `VAPID_PRIVATE_KEY` | `npx web-push generate-vapid-keys` (also change the public key) | Existing web-push subscriptions stop; people re-allow | Admin push alert test |
| `EXPO_ACCESS_TOKEN` | expo.dev → Access tokens | | App push notification |
| `ADMIN_PASSWORD_HASH` (owner password) | `pnpm --filter @toumun/api admin:hash` | Owner signs in with the new password | Owner sign-in |
| `SENTRY_DSN` | Sentry → Client keys | Low risk: only lets someone send errors | An error appears in Sentry |
| `KAMAL_REGISTRY_PASSWORD` | GitHub → Settings → Developer settings → token | | `kamal deploy` pulls the image |
| Deploy SSH key | `ssh-keygen -t ed25519`, replace in `~deploy/.ssh/authorized_keys` | | `ssh deploy@server` over Tailscale |
| Backup private key (age) | `age-keygen` (client) | Old backups stay readable by the leaked key: if R2 access may also be leaked, treat as a breach | Next backup + restore drill with the new key |

Quarterly (and when anyone with access leaves): rotate `BETTER_AUTH_SECRET`-independent keys first: database
passwords, R2 tokens, Cashfree, MSG91, `INTERNAL_API_TOKEN`. Record the date in the password manager.
