#!/usr/bin/env bash
# Zero-downtime rotation of INTERNAL_JOB_SECRET + age alerts, driven by ops/secrets.yaml.
#
#   rotate-secrets.sh [--dry-run] [--only NAME] [--phase rotate|revoke]
#
# Phase rotate (overlap sequence; the OLD value stays valid until the revoke phase):
#   a. read OLD from Supabase Vault (lexio_cron_secret); generate NEW (openssl rand -hex 32)
#   b. Vercel (production, sensitive): upsert CRON_SECRET=OLD and INTERNAL_JOB_SECRET=NEW
#      (the backend accepts either env var)
#   c. redeploy production; wait for NEW => HTTP 200 on the cron route; assert OLD still 200
#   d. update the Vault secret to NEW; run net.http_get from Supabase using the Vault secret and
#      check net._http_response for 200 (proves the pg_cron path)
#   e. write non-secret state to $STATE_FILE (rotation-state.json)
#   Any failure: non-zero exit, CRON_SECRET is NOT deleted, the old value stays valid.
#   Also (always): age alerts for manual secrets and for a stale temporary CRON_SECRET.
# Phase revoke (only if state all_ok): delete the temporary CRON_SECRET, redeploy, verify.
#
# Secret values live only in shell variables, 0600 temp files (removed immediately) and
# curl config files; they never appear on a command line and are never printed. In GitHub
# Actions each value is registered with ::add-mask:: first.
#
# vault.update_secret(secret_id uuid, new_secret text, new_name text, new_description text):
#   https://supabase.com/docs/guides/database/vault (fetched 2026-11-27; the page shows the
#   4-argument call, we pass only the first two and rely on the trailing args defaulting to null
#   - NOT verified against a live project).
#
# Required env (non-dry-run): VERCEL_TOKEN VERCEL_ORG_ID VERCEL_BACKEND_PROJECT_ID
#   SUPABASE_ACCESS_TOKEN SUPABASE_PRODUCTION_PROJECT_ID GH_TOKEN (issues) [GH_REPO]
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MANIFEST="${MANIFEST:-$SCRIPT_DIR/secrets.yaml}"
DATES_FILE="${DATES_FILE:-$SCRIPT_DIR/secret-dates.yaml}"
STATE_FILE="${STATE_FILE:-rotation-state.json}"
VERCEL_API="${VERCEL_API:-https://api.vercel.com}"
VERIFY_TRIES="${VERIFY_TRIES:-12}"
VERIFY_SLEEP="${VERIFY_SLEEP:-10}"
STALE_CRON_DAYS=7
VAULT_NAME="lexio_cron_secret"
SELF="INTERNAL_JOB_SECRET"

DRY_RUN=false
ONLY=""
PHASE="rotate"

usage() { printf 'Usage: %s [--dry-run] [--only NAME] [--phase rotate|revoke]\n' "$0" >&2; exit 2; }
while (($#)); do
  case "$1" in
    --dry-run) DRY_RUN=true ;;
    --only) [[ $# -ge 2 ]] || usage; ONLY="$2"; shift ;;
    --phase) [[ $# -ge 2 ]] || usage; PHASE="$2"; shift ;;
    *) usage ;;
  esac
  shift
done
[[ "$PHASE" == rotate || "$PHASE" == revoke ]] || usage

log() { printf '%s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

TMPD=""
# shellcheck disable=SC2329  # invoked via trap
cleanup() { if [[ -n "$TMPD" ]]; then rm -rf "$TMPD"; fi; }
trap cleanup EXIT
if [[ "$DRY_RUN" != true ]]; then TMPD="$(mktemp -d)"; fi

# ---------- result table: lines "secret|step|status|detail" ----------
STEPS=""
add_step() { STEPS="${STEPS}$1|$2|$3|${4:-}"$'\n'; }
set_step() { # secret step status [detail]
  local out="" s st stat det
  while IFS='|' read -r s st stat det; do
    [[ -n "$s" ]] || continue
    if [[ "$s" == "$1" && "$st" == "$2" ]]; then stat="$3"; det="${4:-$det}"; fi
    out="${out}$s|$st|$stat|$det"$'\n'
  done <<EOF
$STEPS
EOF
  STEPS="$out"
}
print_table() {
  printf '\n%-28s %-34s %-9s %s\n' SECRET STEP STATUS DETAIL
  local s st stat det
  while IFS='|' read -r s st stat det; do
    [[ -n "$s" ]] || continue
    printf '%-28s %-34s %-9s %s\n' "$s" "$st" "$stat" "$det"
  done <<EOF
$STEPS
EOF
}
mask() { if [[ -n "${GITHUB_ACTIONS:-}" ]]; then printf '::add-mask::%s\n' "$1"; fi; }

ROTATE_STEPS="read-old-from-vault generate-new vercel-upsert-cron-secret-old vercel-upsert-internal-new redeploy-production verify-new-200 verify-old-still-200 vault-update pg-cron-http-check write-state"
REVOKE_STEPS="read-new-from-vault verify-new-200-before delete-temp-cron-secret redeploy-production verify-new-200-after verify-bogus-403 confirm-cron-secret-gone"

# ---------- manifest ----------
[[ -f "$MANIFEST" ]] || die "manifest not found: $MANIFEST"
command -v yq >/dev/null || die "yq (mikefarah v4) is required"
command -v jq >/dev/null || die "jq is required"
API_BASE="$(yq '.api_base_url' "$MANIFEST")"
CRON_ROUTE="$(yq '.cron_route' "$MANIFEST")"
CRON_URL="${API_BASE}${CRON_ROUTE}"
REPO_SLUG="${GH_REPO:-${GITHUB_REPOSITORY:-$(yq '.repo' "$MANIFEST")}}"
MAX_AGE_AUTO="$(N="$SELF" yq '.secrets[] | select(.name == env(N)) | .max_age_days' "$MANIFEST")"
GENERATOR="$(N="$SELF" yq '.secrets[] | select(.name == env(N)) | .generator' "$MANIFEST")"
[[ "$GENERATOR" == random-hex-32 ]] || die "unsupported generator for $SELF: $GENERATOR"
MANUAL_NAMES="$(yq '.secrets[] | select(.mode == "manual") | .name' "$MANIFEST")"

if [[ -n "$ONLY" && "$ONLY" != "$SELF" ]]; then
  if printf '%s\n' "$MANUAL_NAMES" | grep -Fxq "$ONLY"; then
    die "$ONLY is a manual secret; the script never rotates it"
  fi
  die "unknown secret: $ONLY"
fi

# ---------- helpers ----------
require_env() {
  local v
  for v in "$@"; do [[ -n "${!v:-}" ]] || die "missing required env: $v"; done
}

to_epoch() { date -u -d "$1" +%s 2>/dev/null || date -u -j -f '%Y-%m-%d' "$1" +%s; }
days_since_epoch() { echo $(($(date -u +%s) - $1)) | awk '{printf "%d", $1/86400}'; }

# vapi METHOD PATH [BODYFILE] -> response body on stdout; non-2xx => return 1.
vapi() {
  local method="$1" path="$2" body="${3:-}" sep='?' cfg="$TMPD/vapi.cfg" out="$TMPD/vapi.out" code
  case "$path" in *\?*) sep='&' ;; esac
  printf 'header = "Authorization: Bearer %s"\n' "$VERCEL_TOKEN" >"$cfg"
  local args=(-sS -m 60 -o "$out" -w '%{http_code}' -X "$method" -K "$cfg")
  if [[ -n "$body" ]]; then args+=(-H 'Content-Type: application/json' --data-binary "@$body"); fi
  args+=("${VERCEL_API}${path}${sep}teamId=${VERCEL_ORG_ID}")
  code="$(curl "${args[@]}" || true)"
  rm -f "$cfg"
  if [[ ! "$code" =~ ^2 ]]; then log "Vercel API $method ${path%%\?*} -> HTTP ${code:-000}"; return 1; fi
  cat "$out"
}

PROJ_ENV_PATH=""
list_envs() { vapi GET "$PROJ_ENV_PATH"; }

env_field() { # json key field -> value of the production env var, or empty
  printf '%s' "$1" | jq -r --arg k "$2" --arg f "$3" \
    '[.envs[]? | select(.key == $k) | select((.target | tostring) | contains("production"))][0][$f] // empty'
}

upsert_env() { # key value (sensitive, production)
  local body="$TMPD/env-body.json"
  K="$1" V="$2" jq -n '{key: $ENV.K, value: $ENV.V, type: "sensitive", target: ["production"]}' >"$body"
  local rc=0
  vapi POST "${PROJ_ENV_PATH}?upsert=true" "$body" >/dev/null || rc=1
  rm -f "$body"
  return "$rc"
}

http_code() { # url token -> status code
  local cfg="$TMPD/curl.cfg" code
  printf 'header = "Authorization: Bearer %s"\n' "$2" >"$cfg"
  code="$(curl -sS -m 30 -o /dev/null -w '%{http_code}' -K "$cfg" "$1" || true)"
  rm -f "$cfg"
  printf '%s' "${code:-000}"
}

wait_for_code() { # url token expected
  local i code=""
  for ((i = 1; i <= VERIFY_TRIES; i++)); do
    code="$(http_code "$1" "$2")"
    if [[ "$code" == "$3" ]]; then return 0; fi
    log "  attempt $i/$VERIFY_TRIES: HTTP $code (want $3)"
    if ((i < VERIFY_TRIES)); then sleep "$VERIFY_SLEEP"; fi
  done
  return 1
}

DEPLOY_URL=""
deploy_prod() {
  # Mirrors the deploy-backend job of deploy-production.yml; VERCEL_TOKEN is read from env.
  if ! (cd "$REPO_ROOT/backend" &&
    VERCEL_ORG_ID="$VERCEL_ORG_ID" VERCEL_PROJECT_ID="$VERCEL_BACKEND_PROJECT_ID" \
      vercel deploy --prod --yes >"$TMPD/deploy.out" 2>"$TMPD/deploy.err"); then
    tail -n 20 "$TMPD/deploy.err" >&2 || true
    return 1
  fi
  DEPLOY_URL="$(tail -n 1 "$TMPD/deploy.out")"
}

# Plain SELECTs that touch vault.*, net.* or cron.* must NOT use --read-only: that runs as
# supabase_read_only_user, which lacks EXECUTE on vault's decrypt function (permission denied).
# Without --read-only (but with --yes, which hosted queries require) it runs as postgres.
# Callers capture stdout only; the CLI's "Target:" line goes to stderr, so the JSON stays clean.
sb_q() { supabase db query --remote="$SUPABASE_PRODUCTION_PROJECT_ID" --yes --output-format json "$1"; }
sb_file() { supabase db query --remote="$SUPABASE_PRODUCTION_PROJECT_ID" --yes --output-format json --file "$1"; }

vault_read() { # prints the current Vault value (callers capture it; never echo it)
  local out
  out="$(sb_q "select decrypted_secret from vault.decrypted_secrets where name = '${VAULT_NAME}'")" || return 1
  # Result shape of the CLI is not pinned; find the field wherever it is.
  printf '%s' "$out" | jq -r '[.. | .decrypted_secret? // empty][0] // empty'
}

# ---------- GitHub issues ----------
upsert_issue() { # title body
  local title="$1" body="$2" num
  num="$(gh issue list --repo "$REPO_SLUG" --state open --search "\"$title\" in:title" \
    --json number,title --jq "[.[] | select(.title == \"$title\")][0].number // empty")" || return 1
  if [[ -n "$num" ]]; then
    gh issue comment "$num" --repo "$REPO_SLUG" --body "$body" >/dev/null
  else
    gh issue create --repo "$REPO_SLUG" --title "$title" --body "$body" >/dev/null
  fi
}

# ---------- rotate phase ----------
STATE_ENV_ID=""
ROT_ERR=0

rotate_internal() {
  local old="" new="" s="$SELF" id_json cron_id

  old="$(vault_read)" && [[ -n "$old" ]] || { log "could not read $VAULT_NAME from Vault"; return 1; }
  mask "$old"
  set_step "$s" read-old-from-vault Done
  new="$(openssl rand -hex 32)" && [[ ${#new} -eq 64 ]] || { log "openssl rand failed"; return 1; }
  mask "$new"
  set_step "$s" generate-new Done

  upsert_env CRON_SECRET "$old" || return 1
  set_step "$s" vercel-upsert-cron-secret-old Done
  upsert_env "$SELF" "$new" || return 1
  set_step "$s" vercel-upsert-internal-new Done
  id_json="$(list_envs)" || return 1
  cron_id="$(env_field "$id_json" CRON_SECRET id)"
  STATE_ENV_ID="$cron_id"

  deploy_prod || return 1
  set_step "$s" redeploy-production Done "$DEPLOY_URL"

  wait_for_code "$CRON_URL" "$new" 200 || { log "new value never returned 200"; return 1; }
  set_step "$s" verify-new-200 Done
  [[ "$(http_code "$CRON_URL" "$old")" == 200 ]] || { log "old value no longer returns 200 (overlap broken)"; return 1; }
  set_step "$s" verify-old-still-200 Done

  local sqlf="$TMPD/vault-update.sql"
  printf "select vault.update_secret(id, '%s') from vault.secrets where name = '%s';\n" "$new" "$VAULT_NAME" >"$sqlf"
  local rc=0
  sb_file "$sqlf" >/dev/null || rc=1
  rm -f "$sqlf"
  ((rc == 0)) || { log "Vault update failed"; return 1; }
  set_step "$s" vault-update Done

  local req_out req_id i code=""
  req_out="$(sb_file_sql "select net.http_get(url := '${CRON_URL}', headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = '${VAULT_NAME}'))) as request_id;")" || return 1
  req_id="$(printf '%s' "$req_out" | jq -r '[.. | .request_id? // empty][0] // empty')"
  [[ "$req_id" =~ ^[0-9]+$ ]] || { log "no net.http_get request id returned"; return 1; }
  for ((i = 1; i <= 6; i++)); do
    sleep "$((VERIFY_SLEEP / 2))"
    code="$(sb_q "select status_code from net._http_response where id = ${req_id}" |
      jq -r '[.. | .status_code? // empty][0] // empty')" || code=""
    [[ "$code" == 200 ]] && break
    log "  pg_net attempt $i/6: status '${code:-none}'"
  done
  [[ "$code" == 200 ]] || { log "pg_cron path check failed (status '${code:-none}')"; return 1; }
  set_step "$s" pg-cron-http-check Done
  return 0
}

sb_file_sql() { # run non-secret SQL via a temp file (--yes: hosted mutation)
  local f="$TMPD/q.sql" rc=0
  printf '%s\n' "$1" >"$f"
  sb_file "$f" || rc=1
  rm -f "$f"
  return "$rc"
}

write_state() { # ok-flag
  jq -n --arg name "$SELF" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg id "$STATE_ENV_ID" \
    --arg url "$DEPLOY_URL" --argjson ok "$1" \
    '{name: $name, rotated_at: $at, cron_secret_env_id: $id, deployment_url: $url, all_ok: $ok}' >"$STATE_FILE"
}

# ---------- age alerts ----------
check_manual_ages() {
  local name max src age="" det d ms epoch
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    max="$(N="$name" yq '.secrets[] | select(.name == env(N)) | .max_age_days' "$MANIFEST")"
    src="$(N="$name" yq '.secrets[] | select(.name == env(N)) | .age_source' "$MANIFEST")"
    age=""
    if [[ "$src" == vercel-env ]]; then
      ms="$(env_field "$ENVS_JSON" "$name" updatedAt)"
      if [[ -n "$ms" ]]; then age="$(days_since_epoch "$((ms / 1000))")"; fi
    else
      d="$(N="$name" yq '.[env(N)].last_rotated // ""' "$DATES_FILE" 2>/dev/null || true)"
      if [[ -n "$d" && "$d" != null ]] && epoch="$(to_epoch "$d")"; then age="$(days_since_epoch "$epoch")"; fi
    fi
    if [[ -z "$age" ]]; then
      log "WARNING: age of $name unknown (source: $src)"
      set_step "$name" age-check "Not done" "age unknown ($src)"
      continue
    fi
    if ((age > max)); then
      det="${age}d old, limit ${max}d - issue"
      if upsert_issue "Secret rotation due: $name" "$name is ${age} days old (limit ${max} days, source: ${src}). Rotate it manually; for GitHub-hosted secrets then update ops/secret-dates.yaml."; then
        set_step "$name" age-check Done "$det"
      else
        set_step "$name" age-check "Not done" "issue creation failed"
        ROT_ERR=1
      fi
    else
      set_step "$name" age-check Done "${age}d old, limit ${max}d - ok"
    fi
  done <<EOF
$MANUAL_NAMES
EOF
}

check_stale_cron_secret() {
  local ms age
  ms="$(env_field "$ENVS_JSON" CRON_SECRET updatedAt)"
  if [[ -z "$ms" ]]; then
    set_step "$SELF" stale-cron-secret-check Done "no temporary CRON_SECRET"
    return 0
  fi
  age="$(days_since_epoch "$((ms / 1000))")"
  if ((age > STALE_CRON_DAYS)); then
    if upsert_issue "Secret revoke pending: $SELF" "A temporary CRON_SECRET has existed on Vercel for ${age} days: a rotation was never revoked. Run Actions > Revoke Secrets > Run workflow with the run_id of the rotate run."; then
      set_step "$SELF" stale-cron-secret-check Done "CRON_SECRET ${age}d old - issue"
    else
      set_step "$SELF" stale-cron-secret-check "Not done" "issue creation failed"
      ROT_ERR=1
    fi
  else
    set_step "$SELF" stale-cron-secret-check Done "CRON_SECRET ${age}d old - ok"
  fi
}

# ---------- revoke phase ----------
revoke_internal() {
  local s="$SELF" ok env_id new envs key bogus
  [[ -f "$STATE_FILE" ]] || { log "state file not found: $STATE_FILE"; return 1; }
  ok="$(jq -r '.all_ok' "$STATE_FILE")"
  [[ "$ok" == true ]] || { log "state all_ok is not true; refusing to revoke"; return 1; }
  env_id="$(jq -r '.cron_secret_env_id // empty' "$STATE_FILE")"
  [[ -n "$env_id" ]] || { log "state has no cron_secret_env_id"; return 1; }

  new="$(vault_read)" && [[ -n "$new" ]] || { log "could not read $VAULT_NAME from Vault"; return 1; }
  mask "$new"
  set_step "$s" read-new-from-vault Done
  [[ "$(http_code "$CRON_URL" "$new")" == 200 ]] || { log "new value does not return 200; not revoking"; return 1; }
  set_step "$s" verify-new-200-before Done

  # Safety: the id must really be the temporary CRON_SECRET before deleting it.
  envs="$(list_envs)" || return 1
  key="$(printf '%s' "$envs" | jq -r --arg id "$env_id" '[.envs[]? | select(.id == $id)][0].key // empty')"
  if [[ "$key" == "" ]]; then
    log "env $env_id not found (already deleted?); continuing"
  elif [[ "$key" != CRON_SECRET ]]; then
    log "env $env_id is '$key', not CRON_SECRET; refusing to delete"
    return 1
  else
    vapi DELETE "/v9/projects/${VERCEL_BACKEND_PROJECT_ID}/env/${env_id}" >/dev/null || return 1
  fi
  set_step "$s" delete-temp-cron-secret Done

  deploy_prod || return 1
  set_step "$s" redeploy-production Done "$DEPLOY_URL"
  wait_for_code "$CRON_URL" "$new" 200 || { log "new value does not return 200 after revoke"; return 1; }
  set_step "$s" verify-new-200-after Done
  # The old value is unknown here (it exists nowhere any more), so use a random token as a
  # proxy: it proves auth is still enforced. Removal of CRON_SECRET is confirmed below.
  bogus="$(openssl rand -hex 32)"
  mask "$bogus"
  [[ "$(http_code "$CRON_URL" "$bogus")" == 403 ]] || { log "bogus token did not get 403"; return 1; }
  set_step "$s" verify-bogus-403 Done
  envs="$(list_envs)" || return 1
  [[ -z "$(env_field "$envs" CRON_SECRET id)" ]] || { log "CRON_SECRET still present"; return 1; }
  set_step "$s" confirm-cron-secret-gone Done
}

# ---------- main ----------
PROJ_ENV_PATH="/v10/projects/${VERCEL_BACKEND_PROJECT_ID:-PROJECT}/env"

if [[ "$DRY_RUN" == true ]]; then
  log "DRY RUN: no external calls will be made. Phase: $PHASE"
  steps="$ROTATE_STEPS"
  [[ "$PHASE" == revoke ]] && steps="$REVOKE_STEPS"
  for st in $steps; do add_step "$SELF" "$st" Planned; done
  if [[ "$PHASE" == rotate ]]; then
    add_step "$SELF" stale-cron-secret-check Planned ">${STALE_CRON_DAYS}d -> issue"
    while IFS= read -r n; do
      [[ -n "$n" ]] && add_step "$n" age-check Planned "alert if > $(N="$n" yq '.secrets[] | select(.name == env(N)) | .max_age_days' "$MANIFEST")d"
    done <<EOF
$MANUAL_NAMES
EOF
    log "Rotation of $SELF would run when older than ${MAX_AGE_AUTO}d${ONLY:+ (forced by --only)}."
  fi
  print_table
  exit 0
fi

require_env VERCEL_TOKEN VERCEL_ORG_ID VERCEL_BACKEND_PROJECT_ID SUPABASE_ACCESS_TOKEN SUPABASE_PRODUCTION_PROJECT_ID

if [[ "$PHASE" == revoke ]]; then
  for st in $REVOKE_STEPS; do add_step "$SELF" "$st" "Not done"; done
  rc=0
  revoke_internal || rc=1
  print_table
  if ((rc == 0)); then log "Revoke complete: temporary CRON_SECRET removed, new value verified."; else log "Revoke FAILED; CRON_SECRET (if present) was left in place."; fi
  exit "$rc"
fi

# phase rotate
require_env GH_TOKEN
for st in $ROTATE_STEPS; do add_step "$SELF" "$st" "Not done"; done
add_step "$SELF" stale-cron-secret-check "Not done"
while IFS= read -r n; do [[ -n "$n" ]] && add_step "$n" age-check "Not done"; done <<EOF
$MANUAL_NAMES
EOF

ENVS_JSON="$(list_envs)" || die "cannot list Vercel env vars"
due=false
if [[ -n "$ONLY" ]]; then
  due=true
else
  ms="$(env_field "$ENVS_JSON" "$SELF" updatedAt)"
  if [[ -z "$ms" ]]; then
    log "WARNING: $SELF not found on Vercel; treating as due"
    due=true
  else
    age="$(days_since_epoch "$((ms / 1000))")"
    log "$SELF is ${age}d old (limit ${MAX_AGE_AUTO}d)"
    if ((age >= MAX_AGE_AUTO)); then due=true; fi
  fi
fi

rotated=false
if [[ "$due" == true ]]; then
  if rotate_internal; then
    if write_state true; then set_step "$SELF" write-state Done; rotated=true; else ROT_ERR=1; fi
  else
    ROT_ERR=1
    write_state false || true
    log "Rotation FAILED. Old value remains valid; temporary CRON_SECRET (if created) was NOT deleted."
  fi
else
  log "$SELF not due; skipping rotation."
  for st in $ROTATE_STEPS; do set_step "$SELF" "$st" "Not done" "not due"; done
fi

# Alerts use the env list fetched at start (CRON_SECRET age is meaningful only from before this run).
check_manual_ages
check_stale_cron_secret
print_table
if [[ "$rotated" == true ]]; then
  log "Rotation done. Old value still valid. Finalize with Actions > Revoke Secrets > Run workflow (run_id of this run)."
fi
exit "$ROT_ERR"
