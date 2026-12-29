#!/usr/bin/env bash
# Checks the public site live (issue #330's C2 and C4), from Dilo's laptop with az logged in:
#   FM_SITE_RG=<group> FM_SITE_APP=<app> infra/site/verify.sh
# The app: HTTPS only, WebSockets, Node 26 LTS, always on; the managed certificate for FM_SITE_HOST
# (radio.pablodiloreto.com by default) bound SNI and valid for at least 14 more days; https://$FM_SITE_HOST/ serving
# the placeholder page and /healthz answering 200. It only reads. It prints one "ok:" or "FAIL:" line per check and
# exits 1 when any failed.
set -euo pipefail

for var in FM_SITE_RG FM_SITE_APP; do
  [[ -n "${!var:-}" ]] || { echo "verify.sh: $var is required (infra/README.md, \"Sitio público\")" >&2; exit 2; }
done
RG="$FM_SITE_RG"
APP="$FM_SITE_APP"
HOST="${FM_SITE_HOST:-radio.pablodiloreto.com}"
MIN_DAYS=14
FAILED=0

ok() { echo "ok: $*"; }
bad() {
  echo "FAIL: $*"
  FAILED=1
}

# az --output tsv prints booleans as Python does (True/False), so a boolean check compares lower-cased.
check() {
  local what="$1" got="$2" want="$3"
  [[ "$want" == true || "$want" == false ]] && got="${got,,}"
  if [[ "$got" == "$want" ]]; then ok "$what"; else bad "$what (is '${got:-nothing}', wants '$want')"; fi
}

config() { az webapp config show -g "$RG" -n "$APP" --query "$1" --output tsv; }

check "HTTPS only" "$(az webapp show -g "$RG" -n "$APP" --query httpsOnly --output tsv)" true
check "WebSockets on" "$(config webSocketsEnabled)" true
check "Node 26 LTS" "$(config linuxFxVersion)" "NODE|26-lts"
check "always on" "$(config alwaysOn)" true

expiry="$(az webapp config ssl list -g "$RG" --query "[?subjectName=='$HOST'].expirationDate" --output tsv | head -n 1)"
ssl="$(az webapp config hostname list -g "$RG" --webapp-name "$APP" --query "[?name=='$HOST'].sslState" --output tsv)"
if [[ -z "$expiry" ]]; then
  bad "certificate for $HOST: none (run infra/site/bind-domain.sh)"
elif ! expires="$(date -d "$expiry" +%s 2>/dev/null)"; then
  bad "certificate for $HOST: unreadable expiry '$expiry'"
elif ((expires - $(date +%s) < MIN_DAYS * 86400)); then
  bad "certificate for $HOST: expires $expiry, under $MIN_DAYS days (App Service renews it; check the DNS records)"
elif [[ "$ssl" != "SniEnabled" ]]; then
  bad "certificate for $HOST: not bound SNI (is '${ssl:-unbound}'; run infra/site/bind-domain.sh)"
else
  ok "certificate for $HOST: bound SNI, valid until $expiry"
fi

# curl checks the certificate itself: a host it does not cover, or an invalid chain, fails the request.
body="$(mktemp)"
trap 'rm -f "$body"' EXIT
status="$(curl -sS --proto =https --max-time 20 -o "$body" -w '%{http_code}' "https://$HOST/" 2>/dev/null || true)"
if [[ "$status" == "200" ]] && grep -q "El sitio de DiluxOne FM" "$body"; then
  ok "https://$HOST/ serves the placeholder page"
else
  bad "https://$HOST/ does not serve the placeholder page (HTTP ${status:-no answer})"
fi

status="$(curl -sS --proto =https --max-time 20 -o /dev/null -w '%{http_code}' "https://$HOST/healthz" 2>/dev/null || true)"
if [[ "$status" == "200" ]]; then ok "https://$HOST/healthz answers 200"; else bad "https://$HOST/healthz answers ${status:-nothing}, not 200"; fi

exit "$FAILED"
