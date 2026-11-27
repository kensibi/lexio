# Secret rotation

`rotate-secrets.sh` + `.github/workflows/rotate-secrets.yml` rotate secrets listed in
`secrets.yaml` (weekly, or on demand). Secrets older than `max_age_days` are rotated; `--only`/the
`only` input forces one. Manual secrets (DeepSeek, Vercel token) only open a "Secret rotation due" issue.

## One-time setup
**Before the first run, BOTH environments `secrets-admin` and `secrets-revoke` must exist, with
required reviewers on `secrets-revoke`.** The workflow refuses to rotate otherwise (GitHub would
otherwise auto-create an unprotected environment and revoke would run unapproved).
1. GitHub environments: `secrets-admin` (optionally reviewers) and `secrets-revoke` with
   **required reviewers** (you). The revoke job pauses there.
2. Repo secrets: `SECRETS_ADMIN_PAT` (fine-grained PAT on this repo: Secrets write, Actions write,
   Issues write, Administration read for the environment check), `OCI_USER_OCID`, `OCI_TENANCY_OCID`, `OCI_FINGERPRINT`, `OCI_API_PRIVATE_KEY`,
   `OCI_REGION`. Existing ones are reused: `SUPABASE_ACCESS_TOKEN`, `VERCEL_TOKEN`, `VERCEL_ORG_ID`,
   `VERCEL_PROJECT_ID`, `VM_SSH_PRIVATE_KEY`.
3. Repo variables: `OCI_VAULT_OCID` (vault Alexia), `OCI_COMPARTMENT_OCID`, `OCI_KEY_OCID`
   (`lexio-master-key`); `SUPABASE_PRODUCTION_PROJECT_ID` already exists.
4. OCI IAM, CI user group (scope to the vault where possible):
   `Allow group lexio-ci to manage secret-family in compartment <c> where target.vault.id = '<vault-ocid>'`
   `Allow group lexio-ci to use keys in compartment <c> where target.key.id = '<key-ocid>'`
   VM dynamic group (`lexio-vm-group`):
   `Allow dynamic-group lexio-vm-group to read secret-bundles in compartment <c>`
5. **Do this BEFORE merging this branch** (`deploy-production.yml` now runs `fetch-secrets.sh` and
   aborts the backend deploy if it fails): on the VM: put the vault OCID in `~/.config/lexio/vault-id` (or `LEXIO_VAULT_OCID`); the oci CLI
   must be installed, and the instance-principal policy above must be active. Store `SUPABASE_JWKS_URL` and `DEEPSEEK_API_KEY` in the vault if not already.
6. Supabase: the first rotation cannot revoke the pre-existing (unmanaged) key; remove it by hand once.

## Dry run
Actions > Rotate Secrets > Run workflow > `dry_run` = true. Locally, no credentials needed:
`ops/rotate-secrets.sh --dry-run [--only NAME] [--phase revoke]`. It makes no external calls.

## Flow and approval
1. `rotate` job: creates new keys, writes to OCI Vault, GitHub secret, Vercel env (SSH key also added
   to VM `authorized_keys`), verifies, uploads `rotation-state.json` (non-secret, 7 days), then
   triggers `deploy-production.yml` so the VM re-runs `fetch-secrets.sh`.
2. Check the prod deploy and health, then approve the `revoke` job in the Actions UI. It re-verifies
   the new keys, then deletes the old Supabase key / removes the old SSH public key.
3. Any failure: non-zero exit, no revoke, a "Secret rotation failed" issue; the table shows each
   key x destination as Done / Not done.

## Rollback
Old keys stay valid until revoke is approved. To roll back, reject/skip approval and restore the
previous value (OCI Vault: promote the previous secret version; re-run deploy). Delete the unused new
key in Supabase, or let the next run clean it up.

## Caveats
- Rotation writes REPO-level GitHub secrets. Environment-level secrets of the same name (e.g. in
  `prod`) would shadow them. Today `VM_SSH_PRIVATE_KEY` exists only at repo level, which is fine.
- The new Supabase key is a new-style `sb_secret_...` key, not the legacy JWT `service_role` key.
  The backend pins `supabase>=2.9`: verify it works with an `sb_secret` key (run with
  `--only SUPABASE_SERVICE_ROLE_KEY` against staging, or test locally with a hand-created key)
  before enabling the schedule.
- If the new SSH key fails login verification, the script removes its pubkey again (best effort).
