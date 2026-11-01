#!/usr/bin/env bash
# Opens the control center to the people allowed in, through Cloudflare Tunnel + Access (docs/SPEC.md 4.7).
# Usage: sudo infra/tunnel.sh <hostname> <email>... (it asks for the Cloudflare API token and the account id, or
# reads them from CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID).
# Idempotent: a second run with the same arguments changes nothing. Running it with another list of emails is
# how a person is added or removed (infra/README.md).
# FM_PROVISION_ROOT points it at another root (tests); cloudflared, curl, jq and systemctl come from PATH.
set -euo pipefail
shopt -u patsub_replacement 2>/dev/null || true

ROOT="${FM_PROVISION_ROOT:-/}"
ROOT="${ROOT%/}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TUNNEL=diluxone-fm
APP_NAME="DiluxOne FM control center"
SESSION=24h
API=https://api.cloudflare.com/client/v4
CERT="$ROOT/root/.cloudflared/cert.pem"
CONFIG="$ROOT/etc/cloudflared/config.yml"
SECRETS="$ROOT/etc/diluxone/secrets.env"

fail() {
  echo "tunnel.sh: $*" >&2
  exit 1
}

# The arguments: one hostname and at least one email, checked strictly since they go into YAML and JSON.
HOST="${1:-}"
[[ $# -ge 2 ]] || fail "usage: infra/tunnel.sh <hostname> <email>..."
shift
[[ "$HOST" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || fail "not a hostname: $HOST"
EMAILS=()
for email in "$@"; do
  email="${email,,}"
  [[ "$email" =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]+$ ]] || fail "not an email: $email"
  EMAILS+=("$email")
done
# The token is asked for, not passed on sudo's command line, which the process list and sudo's log would show.
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" && -t 0 ]]; then
  read -rsp "Cloudflare API token (Access: Apps and Policies Edit): " CLOUDFLARE_API_TOKEN
  echo
fi
if [[ -z "${CLOUDFLARE_ACCOUNT_ID:-}" && -t 0 ]]; then
  read -rp "Cloudflare account id: " CLOUDFLARE_ACCOUNT_ID
fi
[[ -n "${CLOUDFLARE_API_TOKEN:-}" ]] || fail "CLOUDFLARE_API_TOKEN is missing (Access: Apps and Policies Edit, infra/README.md)"
[[ "${CLOUDFLARE_ACCOUNT_ID:-}" =~ ^[a-f0-9]{32}$ ]] || fail "CLOUDFLARE_ACCOUNT_ID is missing or not an account id"
ACCOUNT="$API/accounts/$CLOUDFLARE_ACCOUNT_ID"

# cloudflared from Cloudflare's apt repository, and jq, when missing.
packages() {
  if ! command -v jq >/dev/null; then
    apt-get update -q && apt-get install -yq jq
    echo "jq: installed"
  fi
  if command -v cloudflared >/dev/null; then
    echo "cloudflared: installed"
    return
  fi
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" \
    > /etc/apt/sources.list.d/cloudflared.list
  apt-get update -q && apt-get install -yq cloudflared
  echo "cloudflared: installed from pkg.cloudflare.com"
}

# One Cloudflare API call: the token goes through stdin, never in argv or a file. Prints the whole answer.
cf_raw() {
  local method="$1" path="$2" body="${3:-}" out
  local args=(-sS -X "$method" -H @- -H "Content-Type: application/json")
  if [[ -n "$body" ]]; then args+=(--data "$body"); fi
  out="$(printf 'Authorization: Bearer %s\n' "$CLOUDFLARE_API_TOKEN" | curl "${args[@]}" "$ACCOUNT$path")" \
    || fail "Cloudflare API: $method $path did not answer"
  jq -e '.success == true' >/dev/null <<<"$out" \
    || fail "Cloudflare API: $method $path: $(jq -r '[.errors[]?.message] | join("; ")' <<<"$out" 2>/dev/null)"
  printf '%s\n' "$out"
}

# One Cloudflare API call. Prints the result.
cf() {
  cf_raw "$@" | jq -c '.result'
}

# Every item of a paginated Cloudflare list, page by page until result_info's last one, as one JSON array. A read
# that comes back short of total_count fails, so a lookup never misses what is on a page it did not read.
cf_list() {
  local path="$1" page=1 pages=1 out items="[]"
  while (( page <= pages )); do
    out="$(cf_raw GET "$path?page=$page&per_page=100")"
    items="$(jq -c --argjson items "$items" '$items + .result' <<<"$out")"
    pages="$(jq -r '.result_info.total_pages // 1' <<<"$out")"
    [[ "$pages" =~ ^[0-9]+$ ]] || fail "Cloudflare API: GET $path: no page count"
    page=$((page + 1))
  done
  jq -e --argjson items "$items" '(.result_info.total_count // ($items | length)) == ($items | length)' >/dev/null <<<"$out" \
    || fail "Cloudflare API: GET $path: the list changed while it was read, run it again"
  printf '%s\n' "$items"
}

# The self-hosted Access application for the hostname, with a 24 h session. Sets APP_ID and AUD.
application() {
  local want apps app
  want="$(jq -nc --arg name "$APP_NAME" --arg domain "$HOST" --arg session "$SESSION" \
    '{name: $name, domain: $domain, type: "self_hosted", session_duration: $session}')"
  apps="$(cf_list /access/apps)"
  app="$(jq -c --arg domain "$HOST" '[.[] | select(.domain == $domain and .type == "self_hosted")][0] // empty' <<<"$apps")"
  if [[ -z "$app" ]]; then
    app="$(cf POST /access/apps "$want")"
    echo "access: application created for $HOST"
  elif [[ "$(jq -r .session_duration <<<"$app")" != "$SESSION" || "$(jq -r .name <<<"$app")" != "$APP_NAME" ]]; then
    app="$(cf PUT "/access/apps/$(jq -r .id <<<"$app")" "$want")"
    echo "access: application updated"
  else
    echo "access: application up to date"
  fi
  APP_ID="$(jq -r .id <<<"$app")"
  AUD="$(jq -r .aud <<<"$app")"
  [[ "$AUD" =~ ^[a-f0-9]+$ ]] || fail "the Access application has no AUD tag"
}

# The application's single allow policy: exactly the given emails, nothing else. Any other policy goes.
policy() {
  local want policies first id
  want="$(jq -nc '{name: "Allowed emails", decision: "allow", precedence: 1,
    include: [$ARGS.positional | unique[] | {email: {email: .}}], exclude: [], require: []}' --args "${EMAILS[@]}")"
  policies="$(cf_list "/access/apps/$APP_ID/policies")"
  first="$(jq -c '.[0] // empty' <<<"$policies")"
  for id in $(jq -r '.[1:][].id' <<<"$policies"); do
    cf DELETE "/access/apps/$APP_ID/policies/$id" >/dev/null
    echo "access: extra policy removed"
  done
  if [[ -z "$first" ]]; then
    cf POST "/access/apps/$APP_ID/policies" "$want" >/dev/null
    echo "access: policy created for ${#EMAILS[@]} email(s)"
  elif jq -e --argjson want "$want" '
      def norm: {decision, include: (.include // [] | sort), exclude: (.exclude // []), require: (.require // [])};
      (norm) == ($want | norm)' >/dev/null <<<"$first"; then
    echo "access: policy up to date"
  else
    cf PUT "/access/apps/$APP_ID/policies/$(jq -r .id <<<"$first")" "$want" >/dev/null
    echo "access: policy updated for ${#EMAILS[@]} email(s)"
  fi
}

# The team domain (<team>.cloudflareaccess.com) the admin guard checks the JWT's issuer against.
team() {
  TEAM_DOMAIN="$(cf GET /access/organizations | jq -r '.auth_domain // empty')"
  [[ "$TEAM_DOMAIN" =~ ^[a-z0-9-]+\.cloudflareaccess\.com$ ]] || fail "the account has no Zero Trust team domain"
  TEAM_NAME="${TEAM_DOMAIN%%.*}"
}

# The diluxone-fm tunnel (locally managed), its credentials, its config and its service.
tunnel() {
  local cft=(cloudflared tunnel --origincert "$CERT") id creds want installed
  id="$("${cft[@]}" list --output json --name "$TUNNEL" | jq -r --arg name "$TUNNEL" '[.[] | select(.name == $name)][0].id // empty')"
  if [[ -z "$id" ]]; then
    "${cft[@]}" create "$TUNNEL" >/dev/null
    id="$("${cft[@]}" list --output json --name "$TUNNEL" | jq -r --arg name "$TUNNEL" '[.[] | select(.name == $name)][0].id // empty')"
    [[ -n "$id" ]] || fail "the tunnel $TUNNEL was not created"
    echo "tunnel: $TUNNEL created"
  else
    echo "tunnel: $TUNNEL reused"
  fi
  mkdir -p "$ROOT/etc/cloudflared"
  creds="$ROOT/etc/cloudflared/$id.json"
  if [[ ! -f "$creds" ]]; then
    (umask 077 && "${cft[@]}" token --cred-file "$creds" "$TUNNEL" >/dev/null)
    echo "tunnel: credentials written"
  fi
  [[ "$(stat -c %a "$creds")" == 600 ]] || chmod 600 "$creds"

  want="$(<"$HERE/cloudflared/config.yml")"
  want="${want//<TUNNEL_ID>/$id}"
  want="${want//<ADMIN_HOSTNAME>/$HOST}"
  want="${want//<TEAM_NAME>/$TEAM_NAME}"
  want="${want//<ACCESS_AUD_TAG>/$AUD}"
  installed=""
  [[ -f "$CONFIG" ]] && installed="$(<"$CONFIG")"
  local changed=0
  if [[ "$installed" != "$want" ]]; then
    # The DNS route goes first, so a failure leaves the config to be written again on the next run. An existing
    # route to this tunnel is fine.
    "${cft[@]}" route dns "$TUNNEL" "$HOST" >/dev/null
    printf '%s\n' "$want" > "$CONFIG"
    chmod 644 "$CONFIG"
    changed=1
    echo "tunnel: $HOST routed, config written"
  else
    echo "tunnel: config up to date"
  fi
  if [[ ! -f "$ROOT/etc/systemd/system/cloudflared.service" ]]; then
    cloudflared --config "$CONFIG" service install >/dev/null
    echo "tunnel: service installed"
  elif (( changed )); then
    systemctl restart cloudflared
    echo "tunnel: service restarted"
  fi
}

# The keys the control center reads, set in secrets.env (mode 600) without touching any other line. The values
# are never printed.
secrets() {
  local -A want=(
    [FM_CF_ACCESS_TEAM_DOMAIN]="$TEAM_DOMAIN"
    [FM_CF_ACCESS_AUD]="$AUD"
    [FM_PUBLIC_ORIGIN]="https://$HOST"
  )
  local text="" key changed=() tmp
  mkdir -p "$(dirname "$SECRETS")"
  [[ -f "$SECRETS" ]] && text="$(<"$SECRETS")"
  local next="$text"
  for key in FM_CF_ACCESS_TEAM_DOMAIN FM_CF_ACCESS_AUD FM_PUBLIC_ORIGIN; do
    local line="$key=${want[$key]}"
    if [[ "$(grep "^$key=" <<<"$next" || true)" == "$line" ]]; then
      continue
    elif grep -q "^$key=" <<<"$next"; then
      next="$(awk -v key="$key" -v line="$line" 'index($0, key "=") == 1 { if (!done++) print line; next } { print }' <<<"$next")"
    else
      next="${next:+$next$'\n'}$line"
    fi
    changed+=("$key")
  done
  if (( ${#changed[@]} )); then
    tmp="$(mktemp "$SECRETS.XXXXXX")"
    chmod 600 "$tmp"
    printf '%s\n' "$next" > "$tmp"
    mv "$tmp" "$SECRETS"
    echo "secrets.env: ${changed[*]} set"
  else
    echo "secrets.env: up to date"
  fi
  [[ "$(stat -c %a "$SECRETS")" == 600 ]] || chmod 600 "$SECRETS"
  if (( ${#changed[@]} )); then
    if systemctl is-active --quiet fm-control; then
      systemctl restart fm-control
      echo "fm-control: restarted"
    else
      echo "fm-control: not running, it reads the new values when it starts"
    fi
  fi
}

packages
[[ -f "$CERT" ]] || fail "no $CERT: run 'cloudflared tunnel login' as root first (infra/README.md)"
application
policy
team
tunnel
secrets
