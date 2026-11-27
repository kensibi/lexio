#!/usr/bin/env bash
# Automated secret rotation driven by ops/secrets.yaml.
#
#   rotate-secrets.sh [--dry-run] [--only NAME] [--phase rotate|revoke]
#
# Phase rotate: for each due secret (older than max_age_days in OCI Vault, or
#   selected with --only), generate a new value into a shell variable, write it
#   to every destination while the OLD key stays valid, verify the new one, and
#   record non-secret state in $STATE_FILE (default rotation-state.json).
# Phase revoke: re-verify the new key, then revoke the old key(s) recorded in the
#   state file - only for entries whose destinations all succeeded.
# Manual secrets (generator: manual) are only age-checked; a GitHub issue
#   "Secret rotation due: <name>" is opened/updated when they are too old.
#
# Secret values live only in shell variables / stdin pipes; they are never
# echoed. In GitHub Actions each value is registered with ::add-mask:: first.
#
# Supabase API shape verified against the official OpenAPI spec
# (https://api.supabase.com/api/v1-json, fetched 2026-11-27):
#   POST   /v1/projects/{ref}/api-keys?reveal=true  body {type:"secret", name, description}
#          -> {id, api_key, name, type, ...}
#   GET    /v1/projects/{ref}/api-keys               -> [{id, name, type, ...}]
#   DELETE /v1/projects/{ref}/api-keys/{id}?reason=  (also accepts was_compromised)
# Auth: Authorization: Bearer $SUPABASE_ACCESS_TOKEN. Key name must match
# ^[a-z_][a-z0-9_]+$ (4-64 chars).
#
# Required env (non-dry-run): OCI_VAULT_OCID OCI_COMPARTMENT_OCID OCI_KEY_OCID
#   SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_REF VM_SSH_PRIVATE_KEY VERCEL_TOKEN
#   VERCEL_ORG_ID VERCEL_PROJECT_ID, and GH_SECRETS_TOKEN (PAT, Secrets:write)
#   for `gh secret set`; GH_TOKEN (default token) is used for issues.
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MANIFEST="${MANIFEST:-$SCRIPT_DIR/secrets.yaml}"
STATE_FILE="${STATE_FILE:-rotation-state.json}"
SB_API="${SB_API:-https://api.supabase.com}"

DRY_RUN=false
ONLY=""
PHASE="rotate"

usage() { printf 'Usage: %s [--dry-run] [--only NAME] [--phase rotate|revoke]\n' "$0" >&2; exit 2; }
while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=true ;;
    --only) [[ $# -ge 2 ]] || usage; ONLY="$2"; shift ;;
    --phase) [[ $# -ge 2 ]] || usage; PHASE="$2"; shift ;;
    -h | --help) usage ;;
    *) usage ;;
  esac
  shift
done
[[ "$PHASE" == rotate || "$PHASE" == revoke ]] || usage

log() { printf '%s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# ---------- results table ----------
K_LIST=(); R_LIST=(); N_LIST=()   # parallel arrays (bash 3.2 compatible)
record() { # name dest result [note]
  local k="$1|$2" i
  for i in "${!K_LIST[@]}"; do
    if [[ "${K_LIST[$i]}" == "$k" ]]; then R_LIST[i]="$3"; N_LIST[i]="${4:-}"; return 0; fi
  done
  K_LIST+=("$k"); R_LIST+=("$3"); N_LIST+=("${4:-}")
}
print_table() {
  printf '\n%-28s %-22s %-10s %s\n' KEY DESTINATION RESULT NOTE
  local i
  for i in "${!K_LIST[@]}"; do
    printf '%-28s %-22s %-10s %s\n' "${K_LIST[$i]%%|*}" "${K_LIST[$i]#*|}" "${R_LIST[$i]}" "${N_LIST[$i]}"
  done
}

mask() { # register a (possibly multi-line) value with the Actions log masker
  [[ "${GITHUB_ACTIONS:-}" == true ]] || return 0
  local line
  while IFS= read -r line; do
    [[ -z "$line" ]] || printf '::add-mask::%s\n' "$line"
  done <<<"$1"
}

# ---------- manifest ----------
command -v yq >/dev/null || die "yq not found"
command -v jq >/dev/null || die "jq not found"
MJSON="$(yq -o=json '.' "$MANIFEST")"
mget() { jq -r "$1" <<<"$MJSON"; }
GH_REPO="$(mget '.repo')"
SB_PREFIX="$(mget '.supabase.key_name_prefix')"
VM_HOST="${VM_HOST:-$(mget '.vm.host')}"
VM_USER="${VM_USER:-$(mget '.vm.user')}"

NAMES=()
while IFS= read -r _n; do NAMES+=("$_n"); done < <(mget '.secrets[].name')
if [[ -n "$ONLY" ]]; then
  printf '%s\n' "${NAMES[@]}" | grep -qx -- "$ONLY" || die "unknown secret: $ONLY"
  NAMES=("$ONLY")
fi
sget() { jq -r --arg n "$name" ".secrets[] | select(.name==\$n) | $1" <<<"$MJSON"; }  # uses caller's $name

# ---------- prerequisites ----------
need_env() { local v; for v in "$@"; do [[ -n "${!v:-}" ]] || die "missing env var: $v"; done; }
need_cmd() { local c; for c in "$@"; do command -v "$c" >/dev/null || die "missing command: $c"; done; }

TMPD=""
cleanup() { [[ -z "$TMPD" ]] || rm -rf "$TMPD"; }
trap cleanup EXIT
if [[ -d /dev/shm && -w /dev/shm ]]; then TMPD="$(mktemp -d -p /dev/shm lexio-rot.XXXXXX)"; else TMPD="$(mktemp -d)"; fi

# ---------- OCI helpers ----------
oci_secret_id() { # name -> id (empty if absent)
  local id
  id="$(oci vault secret list --compartment-id "$OCI_COMPARTMENT_OCID" --vault-id "$OCI_VAULT_OCID" \
    --name "$1" --lifecycle-state ACTIVE --all --query 'data[0].id' --raw-output 2>/dev/null)" || return 1
  [[ "$id" == null ]] && id=""
  printf '%s' "$id"
}
oci_put() { # name value
  local name="$1" b64 id
  b64="$(printf '%s' "$2" | base64 | tr -d '\n')"
  id="$(oci_secret_id "$name")" || return 1
  if [[ -n "$id" ]]; then
    oci vault secret update-base64 --secret-id "$id" --secret-content-content "$b64" >/dev/null || return 1
  else
    oci vault secret create-base64 --compartment-id "$OCI_COMPARTMENT_OCID" --vault-id "$OCI_VAULT_OCID" \
      --key-id "$OCI_KEY_OCID" --secret-name "$name" --secret-content-content "$b64" >/dev/null || return 1
  fi
}
oci_bundle_field() { # name jmespath-query
  oci secrets secret-bundle get-secret-bundle-by-name --secret-name "$1" --vault-id "$OCI_VAULT_OCID" \
    --query "$2" --raw-output
}
oci_version() { oci_bundle_field "$1" 'data."version-number"'; }
oci_age_days() { # name -> integer days since current version created
  local ts
  ts="$(oci_bundle_field "$1" 'data."time-created"')" || return 1
  jq -nr --arg t "$ts" 'now - ($t | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) | . / 86400 | floor'
}
oci_get_value() { oci_bundle_field "$1" 'data."secret-bundle-content".content' | base64 -d; }

# ---------- destination writers (value via stdin/arg var, never printed) ----------
dest_github_secret() { # name value
  printf '%s' "$2" | GH_TOKEN="${GH_SECRETS_TOKEN:-${GH_TOKEN:-}}" gh secret set "$1" --repo "$GH_REPO" >/dev/null
}
dest_vercel_env() { # name value project_dir environment
  (cd "$REPO_ROOT/$3" && printf '%s' "$2" | vercel env add "$1" "$4" --force >/dev/null)
}

publish_to() { # name value  -> writes to every manifest destination; returns 1 if any failed
  local name="$1" value="$2" fail=0 i n type
  n="$(sget '.destinations | length')"
  for ((i = 0; i < n; i++)); do
    type="$(sget ".destinations[$i].type")"
    local ok=0
    case "$type" in
      oci-vault) oci_put "$name" "$value" && ok=1 ;;
      github-secret) dest_github_secret "$name" "$value" && ok=1 ;;
      vercel-env)
        dest_vercel_env "$name" "$value" "$(sget ".destinations[$i].project_dir")" \
          "$(sget ".destinations[$i].environment")" && ok=1 ;;
      *) log "unknown destination type: $type" ;;
    esac
    if ((ok)); then record "$name" "$type" Done; else record "$name" "$type" "Not done" "write failed"; fail=1; fi
  done
  return "$fail"
}

# ---------- state ----------
STATE_JSON='[]'
add_state() { STATE_JSON="$(jq -c --argjson e "$1" '. + [$e]' <<<"$STATE_JSON")"; }

# ---------- Supabase ----------
sb_curl() { curl -sS -f -K <(printf 'header = "Authorization: Bearer %s"\n' "$SUPABASE_ACCESS_TOKEN") "$@"; }
sb_verify() { # apikey -> 0 if REST root accepts it (not 401/403, not 5xx, not network error)
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' -K <(printf 'header = "apikey: %s"\n' "$1") \
    "https://${SUPABASE_PROJECT_REF}.supabase.co/rest/v1/")" || return 1
  [[ "$code" != 401 && "$code" != 403 && "$code" != 000 && "$code" -lt 500 ]]
}

rotate_supabase() { # name
  local name="$1" ref="$SUPABASE_PROJECT_REF" old_ids new_name resp new_val new_id fail=0
  old_ids="$(sb_curl "$SB_API/v1/projects/$ref/api-keys" |
    jq -c --arg p "$SB_PREFIX" '[.[] | select(.type=="secret" and (.name|startswith($p))) | .id]')" ||
    { record "$name" generate "Not done" "list keys failed"; return 1; }
  new_name="${SB_PREFIX}$(date -u +%Y%m%d_%H%M%S)"
  resp="$(sb_curl -X POST -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg n "$new_name" '{type:"secret",name:$n,description:"rotated by ops/rotate-secrets.sh"}')" \
    "$SB_API/v1/projects/$ref/api-keys?reveal=true")" ||
    { record "$name" generate "Not done" "create key failed"; return 1; }
  new_val="$(jq -r '.api_key // empty' <<<"$resp")"
  new_id="$(jq -r '.id // empty' <<<"$resp")"
  resp=""
  [[ -n "$new_val" && -n "$new_id" ]] || { record "$name" generate "Not done" "unexpected response"; return 1; }
  mask "$new_val"
  record "$name" generate Done "new key id $new_id"
  publish_to "$name" "$new_val" || fail=1
  if sb_verify "$new_val"; then record "$name" verify-rest Done; else record "$name" verify-rest "Not done" "REST check failed"; fail=1; fi
  local ver=""
  ver="$(oci_version "$name" 2>/dev/null || true)"
  add_state "$(jq -nc --arg n "$name" --arg id "$new_id" --argjson old "$old_ids" --arg v "$ver" \
    --arg ts "$(date -u +%FT%TZ)" --argjson ok "$([[ $fail == 0 ]] && echo true || echo false)" \
    '{name:$n,generator:"supabase-api-key",new_key_id:$id,old_key_ids:$old,new_version:$v,rotated_at:$ts,all_ok:$ok}')"
  new_val=""
  return "$fail"
}

revoke_supabase() { # state-entry
  local e="$1" name id fail=0 cur new_val
  name="$(jq -r .name <<<"$e")"
  cur="$(oci_version "$name")" || { record "$name" revoke-old-key "Not done" "OCI read failed"; return 1; }
  [[ "$cur" == "$(jq -r .new_version <<<"$e")" ]] ||
    { record "$name" revoke-old-key "Not done" "vault version changed since rotate"; return 1; }
  new_val="$(oci_get_value "$name")" || { record "$name" revoke-old-key "Not done" "OCI read failed"; return 1; }
  mask "$new_val"
  sb_verify "$new_val" || { record "$name" revoke-old-key "Not done" "new key failed re-verify"; return 1; }
  new_val=""
  if [[ "$(jq '.old_key_ids|length' <<<"$e")" == 0 ]]; then
    record "$name" revoke-old-key Done "no managed old key (revoke legacy key manually once)"
    return 0
  fi
  for id in $(jq -r '.old_key_ids[]' <<<"$e"); do
    [[ "$id" != "$(jq -r .new_key_id <<<"$e")" ]] || continue
    sb_curl -X DELETE "$SB_API/v1/projects/$SUPABASE_PROJECT_REF/api-keys/$id?reason=rotated" >/dev/null || fail=1
  done
  if ((fail)); then record "$name" revoke-old-key "Not done" "DELETE failed"; else record "$name" revoke-old-key Done; fi
  return "$fail"
}

# ---------- SSH ----------
KH="$TMPD/known_hosts"
ssh_cmd() { # keyfile remote-command...
  local key="$1"; shift
  ssh -i "$key" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new \
    -o UserKnownHostsFile="$KH" -o ConnectTimeout=15 "$VM_USER@$VM_HOST" "$@"
}
write_key() { printf '%s\n' "$2" >"$1"; chmod 600 "$1"; }

rotate_ssh() { # name
  local name="$1" tagp tag old_pub old_blob old_tag new_pub new_blob new_val fail=0 ver=""
  tagp="$(sget '.tag_prefix')"
  tag="${tagp}$(date -u +%Y%m%d)"
  write_key "$TMPD/old" "$VM_SSH_PRIVATE_KEY"
  old_pub="$(ssh-keygen -y -f "$TMPD/old")" || { record "$name" generate "Not done" "cannot read current key"; return 1; }
  old_blob="$(awk '{print $2}' <<<"$old_pub")"
  ssh-keygen -q -t ed25519 -N '' -C "$tag" -f "$TMPD/new" || { record "$name" generate "Not done" "ssh-keygen failed"; return 1; }
  new_pub="$(cat "$TMPD/new.pub")"
  new_blob="$(awk '{print $2}' <<<"$new_pub")"
  new_val="$(cat "$TMPD/new")"
  mask "$new_val"
  record "$name" generate Done "tag $tag"
  old_tag="$(ssh_cmd "$TMPD/old" "grep -F -- '$old_blob' ~/.ssh/authorized_keys | awk '{print \$3}' | head -1" 2>/dev/null || true)"
  # 1. authorize new key via the OLD key
  if printf '%s\n' "$new_pub" | ssh_cmd "$TMPD/old" 'umask 077; mkdir -p ~/.ssh; cat >> ~/.ssh/authorized_keys'; then
    record "$name" vm-authorized-keys Done
  else
    record "$name" vm-authorized-keys "Not done" "append failed"; return 1
  fi
  # 2. verify login with the NEW key before publishing it anywhere
  if ssh_cmd "$TMPD/new" true; then record "$name" verify-ssh-login Done
  else
    record "$name" verify-ssh-login "Not done" "new key rejected"
    # best-effort orphan cleanup: remove the new pubkey again via the OLD key
    if ssh_cmd "$TMPD/old" "set -e; f=\$HOME/.ssh/authorized_keys; t=\$(mktemp); grep -vF -- '$new_blob' \"\$f\" >\"\$t\" || true; grep -qF -- '$old_blob' \"\$t\"; cat \"\$t\" >\"\$f\"; rm -f \"\$t\"" 2>/dev/null; then
      record "$name" cleanup-new-pubkey Done "orphan removed"
    else
      record "$name" cleanup-new-pubkey "Not done" "remove tag $tag from authorized_keys manually"
    fi
    return 1
  fi
  # 3. publish
  publish_to "$name" "$new_val" || fail=1
  ver="$(oci_version "$name" 2>/dev/null || true)"
  add_state "$(jq -nc --arg n "$name" --arg ot "$old_tag" --arg ob "$old_blob" --arg nt "$tag" --arg nb "$new_blob" \
    --arg v "$ver" --arg ts "$(date -u +%FT%TZ)" --argjson ok "$([[ $fail == 0 ]] && echo true || echo false)" \
    '{name:$n,generator:"ssh-keygen-ed25519",old_tag:$ot,old_pubkey_blob:$ob,new_tag:$nt,new_pubkey_blob:$nb,new_version:$v,rotated_at:$ts,all_ok:$ok}')"
  new_val=""
  return "$fail"
}

revoke_ssh() { # state-entry
  local e="$1" name old_blob new_blob cur
  name="$(jq -r .name <<<"$e")"
  old_blob="$(jq -r .old_pubkey_blob <<<"$e")"
  new_blob="$(jq -r .new_pubkey_blob <<<"$e")"
  [[ -n "$old_blob" && "$old_blob" != "$new_blob" ]] || { record "$name" revoke-old-key "Not done" "bad state"; return 1; }
  cur="$(oci_version "$name")" || { record "$name" revoke-old-key "Not done" "OCI read failed"; return 1; }
  [[ "$cur" == "$(jq -r .new_version <<<"$e")" ]] ||
    { record "$name" revoke-old-key "Not done" "vault version changed since rotate"; return 1; }
  local val
  val="$(oci_get_value "$name")" || { record "$name" revoke-old-key "Not done" "OCI read failed"; return 1; }
  mask "$val"
  write_key "$TMPD/cur" "$val"
  val=""
  ssh_cmd "$TMPD/cur" true || { record "$name" revoke-old-key "Not done" "new key failed re-verify"; return 1; }
  # Remove the old key line (matched by key blob, which also covers its lexio-deploy-<date> tag);
  # refuse to write if the new key would disappear.
  if ssh_cmd "$TMPD/cur" "set -e; f=\$HOME/.ssh/authorized_keys; t=\$(mktemp); grep -vF -- '$old_blob' \"\$f\" >\"\$t\" || true; grep -qF -- '$new_blob' \"\$t\"; cat \"\$t\" >\"\$f\"; rm -f \"\$t\""; then
    if ssh_cmd "$TMPD/cur" true; then record "$name" revoke-old-key Done; else record "$name" revoke-old-key "Not done" "login failed after revoke"; return 1; fi
  else
    record "$name" revoke-old-key "Not done" "authorized_keys edit failed"; return 1
  fi
}

# ---------- manual secrets ----------
gh_issue() { GH_TOKEN="${GH_ISSUE_TOKEN:-${GH_TOKEN:-}}" gh "$@"; }
check_manual() { # name
  local name="$1" max age title body num requested=false
  [[ -n "$ONLY" && "$ONLY" == "$name" ]] && requested=true
  max="$(sget '.max_age_days')"
  title="Secret rotation due: $name"
  if age="$(oci_age_days "$name" 2>/dev/null)"; then
    if ((age <= max)) && ! $requested; then record "$name" age-check Done "age ${age}d <= ${max}d"; return 0; fi
    body="Secret \`$name\` is ${age} days old (max ${max})."
    if $requested; then body="$body Rotation was requested manually (--only)."; fi
    body="$body Rotate it manually at the provider, then store the new value in OCI Vault \`Alexia\` (and any other destination)."
  else
    age="unknown"
    body="Secret \`$name\` has no readable version in OCI Vault, so its age cannot be checked (max ${max}d). Store it in the vault after the next manual rotation."
    if $requested; then body="$body Rotation was requested manually (--only)."; fi
  fi
  num="$(gh_issue issue list --repo "$GH_REPO" --state open --search "\"$title\" in:title" --json number,title |
    jq -r --arg t "$title" '[.[]|select(.title==$t)][0].number // empty')" || num=""
  if [[ -n "$num" ]]; then
    gh_issue issue comment "$num" --repo "$GH_REPO" --body "$body (checked $(date -u +%F))" >/dev/null || { record "$name" age-check "Not done" "issue update failed"; return 1; }
  else
    gh_issue issue create --repo "$GH_REPO" --title "$title" --body "$body" >/dev/null || { record "$name" age-check "Not done" "issue create failed"; return 1; }
  fi
  if $requested; then
    record "$name" age-check "Not done" "due (requested manually, age ${age}), issue opened/updated"
  else
    record "$name" age-check "Not done" "due (age ${age}), issue opened/updated"
  fi
}

# ---------- dry-run ----------
plan_one() {
  local name="$1" gen max n i
  gen="$(sget '.generator')"; max="$(sget '.max_age_days')"
  printf '[dry-run] %s (generator=%s, max_age_days=%s)\n' "$name" "$gen" "$max"
  case "$gen" in
    manual) printf '  - check age of OCI secret; open/update issue "Secret rotation due: %s" if older than %sd (always, when selected with --only)\n' "$name" "$max"
      record "$name" age-check Planned ;;
    supabase-api-key)
      printf '  - list existing %s* keys (old), create new secret key via POST /v1/projects/<ref>/api-keys\n' "$SB_PREFIX"
      record "$name" generate Planned ;;
    ssh-keygen-ed25519)
      printf '  - ssh-keygen ed25519 in tmpdir; append pubkey to %s@%s authorized_keys via OLD key; verify login with NEW key\n' "$VM_USER" "$VM_HOST"
      record "$name" vm-authorized-keys Planned; record "$name" verify-ssh-login Planned ;;
  esac
  if [[ "$gen" != manual ]]; then
    n="$(jq -r --arg n "$name" '.secrets[]|select(.name==$n)|.destinations|length' <<<"$MJSON")"
    for ((i = 0; i < n; i++)); do
      printf '  - write to %s\n' "$(sget ".destinations[$i].type")"
      record "$name" "$(sget ".destinations[$i].type")" Planned
    done
    printf '  - verify new key; write state to %s; old key revoked only in phase revoke (revoke=%s)\n' "$STATE_FILE" "$(sget '.revoke')"
  fi
}

# ---------- main ----------
if $DRY_RUN; then
  printf '[dry-run] phase=%s repo=%s only=%s\n' "$PHASE" "$GH_REPO" "${ONLY:-<all>}"
  for name in "${NAMES[@]}"; do
    if [[ "$PHASE" == revoke ]]; then
      [[ "$(sget '.revoke // false')" == true ]] || continue
      printf '[dry-run] %s: would revoke old key(s) listed in %s if all destinations were verified\n' "$name" "$STATE_FILE"
      record "$name" revoke-old-key Planned
    else
      plan_one "$name"
    fi
  done
  print_table
  printf '\nDry run: no external calls made, nothing changed.\n'
  exit 0
fi

need_cmd oci gh curl jq
need_env OCI_VAULT_OCID OCI_COMPARTMENT_OCID OCI_KEY_OCID

FAILED=0
if [[ "$PHASE" == rotate ]]; then
  for name in "${NAMES[@]}"; do
    gen="$(sget '.generator')"
    if [[ "$gen" == manual ]]; then
      check_manual "$name" || FAILED=1
      continue
    fi
    # Rotate only when due (or explicitly selected with --only)
    if [[ -z "$ONLY" ]]; then
      max="$(sget '.max_age_days')"
      if age="$(oci_age_days "$name" 2>/dev/null)" && ((age <= max)); then
        record "$name" age-check Done "age ${age}d <= ${max}d, not due"
        continue
      fi
    fi
    case "$gen" in
      supabase-api-key)
        need_env SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_REF GH_SECRETS_TOKEN VERCEL_TOKEN VERCEL_ORG_ID VERCEL_PROJECT_ID
        need_cmd vercel
        rotate_supabase "$name" || FAILED=1 ;;
      ssh-keygen-ed25519)
        need_env VM_SSH_PRIVATE_KEY GH_SECRETS_TOKEN
        need_cmd ssh ssh-keygen
        mask "$VM_SSH_PRIVATE_KEY"
        rotate_ssh "$name" || FAILED=1 ;;
      *) die "unknown generator: $gen" ;;
    esac
  done
  printf '%s\n' "$STATE_JSON" | jq '.' >"$STATE_FILE"
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    printf 'rotated=%s\n' "$(jq -r 'any(.[]; .all_ok) | tostring' <<<"$STATE_JSON")" >>"$GITHUB_OUTPUT"
  fi
else
  [[ -f "$STATE_FILE" ]] || die "state file not found: $STATE_FILE"
  need_env SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_REF
  need_cmd ssh
  for name in "${NAMES[@]}"; do
    e="$(jq -c --arg n "$name" '[.[]|select(.name==$n)][0] // empty' "$STATE_FILE")"
    [[ -n "$e" ]] || continue
    if [[ "$(jq -r .all_ok <<<"$e")" != true ]]; then
      record "$name" revoke-old-key "Not done" "rotation not fully verified"; FAILED=1; continue
    fi
    case "$(jq -r .generator <<<"$e")" in
      supabase-api-key) revoke_supabase "$e" || FAILED=1 ;;
      ssh-keygen-ed25519) revoke_ssh "$e" || FAILED=1 ;;
    esac
  done
fi

print_table
if ((FAILED)); then
  log "One or more steps failed. Old keys were NOT revoked by this run unless listed as Done above."
  exit 1
fi
