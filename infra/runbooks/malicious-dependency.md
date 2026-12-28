# Malicious or compromised dependency

**Signs:** a security advisory or news about a package we use (npm, Expo, GitHub Action, Docker image); the
security workflow fails on `pnpm audit`, Trivy, Semgrep or gitleaks; Renovate opens an urgent PR; unexpected
network calls or files in a build.

## What already limits the damage

- New package versions are only installed once they are a day old (`minimumReleaseAge: 1440`), so most hijacked
  releases are pulled before we could install them. Renovate waits 3 days.
- Only packages listed in `allowBuilds` (pnpm-workspace.yaml) may run install scripts. A package can't silently
  gain a trusted publisher downgrade (`trustPolicy: no-downgrade`) or pull code from git URLs (`blockExoticSubdeps`).
- Exact versions and a lockfile; CI installs with `--frozen-lockfile`. GitHub Actions pinned to commit SHAs.
- Containers run as a non-root user with a read-only filesystem and no Linux capabilities.

## Steps

1. **Are we affected?** `pnpm why <package>` from the repo root shows whether, and through what, it is installed,
   and which version. Compare with the bad versions in the advisory. Check the Docker images too:
   `trivy image <registry>/neikart-api:<version>`.
2. **Not affected:** nothing to change. Check Renovate hasn't opened a PR for a bad version (it waits 3 days, and the
   advisory usually lands first); close it if it has. Note it in the security log.
3. **Affected, not yet deployed** (only on a laptop or CI): pin the last good version (an exact version under `overrides:` in
   pnpm-workspace.yaml), `pnpm install`, rebuild. Treat any machine that ran `pnpm install` with the bad
   version as exposed: rotate the secrets that machine held ([leaked-secret.md](leaked-secret.md)), starting with
   GitHub tokens, the Kamal registry password and anything in `.env`.
4. **Affected and deployed:** pin the good version, rebuild and deploy now. Then assume the server's secrets were
   read: rotate every secret in `.kamal/secrets` ([leaked-secret.md](leaked-secret.md)). Look for what it did:
   outbound connections in Cloudflare and server logs, new files or processes (`docker diff <container>`), changes
   in the audit log. If it could reach personal data, go to [data-breach.md](data-breach.md) (the 6-hour clock).
5. **A GitHub Action:** replace the pinned SHA with a known-good one, re-run, and rotate any secret that workflow
   could read (it only reads the ones its job uses).
6. **Afterwards:** remove the override once a clean upstream release is out and a day old. Record the package,
   versions, dates and what was rotated.
