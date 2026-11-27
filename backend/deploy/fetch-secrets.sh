#!/usr/bin/env bash
# Runs ON THE VM. Fetches the latest version of each vault secret listed in
# SECRETS using the VM's OCI instance principal and rewrites backend/.env
# atomically (umask 077, mktemp + mv). Non-vault lines already in .env are kept;
# lines for the vault-managed keys are replaced. Idempotent. Never prints values.
#
# Config: LEXIO_VAULT_OCID env var, or the file ~/.config/lexio/vault-id
# (the OCID of OCI Vault "Alexia", uk-london-1). Optional: ENV_FILE override.
set -euo pipefail
umask 077
export PATH="$HOME/bin:$HOME/.local/bin:$PATH"

# Secret names fetched from OCI Vault (each becomes KEY=value in .env)
SECRETS=(SUPABASE_SERVICE_ROLE_KEY SUPABASE_JWKS_URL DEEPSEEK_API_KEY)
# Non-secret defaults, written only if not already present in .env
DEFAULTS=("SUPABASE_URL=https://onrhakwmnrvaushraxfv.supabase.co" "REDIS_URL=redis://redis:6379/0" "ENVIRONMENT=production")

ENV_FILE="${ENV_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.env}"
VAULT_OCID="${LEXIO_VAULT_OCID:-}"
[[ -n "$VAULT_OCID" || ! -r "$HOME/.config/lexio/vault-id" ]] || VAULT_OCID="$(tr -d '[:space:]' <"$HOME/.config/lexio/vault-id")"
[[ -n "$VAULT_OCID" ]] || { echo "ERROR: set LEXIO_VAULT_OCID or ~/.config/lexio/vault-id" >&2; exit 1; }
command -v oci >/dev/null || { echo "ERROR: oci CLI not found" >&2; exit 1; }

TMP="$(mktemp "$(dirname "$ENV_FILE")/.env.XXXXXX")"
trap 'rm -f "$TMP"' EXIT

# Keep existing lines that are not vault-managed keys
if [[ -f "$ENV_FILE" ]]; then
  pattern="^($(IFS='|'; echo "${SECRETS[*]}"))="
  grep -Ev "$pattern" "$ENV_FILE" >"$TMP" || true
fi
for d in "${DEFAULTS[@]}"; do
  grep -q "^${d%%=*}=" "$TMP" || printf '%s\n' "$d" >>"$TMP"
done

for name in "${SECRETS[@]}"; do
  b64="$(oci secrets secret-bundle get-secret-bundle-by-name --auth instance_principal \
    --vault-id "$VAULT_OCID" --secret-name "$name" \
    --query 'data."secret-bundle-content".content' --raw-output)" ||
    { echo "ERROR: failed to fetch $name" >&2; exit 1; }
  value="$(printf '%s' "$b64" | base64 -d)"
  [[ -n "$value" && "$value" != *$'\n'* ]] || { echo "ERROR: $name empty or multi-line" >&2; exit 1; }
  printf '%s=%s\n' "$name" "$value" >>"$TMP"
  echo "fetched $name"
done

chmod 600 "$TMP"
mv "$TMP" "$ENV_FILE"
trap - EXIT
echo "wrote $ENV_FILE"
