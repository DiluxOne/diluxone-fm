#!/usr/bin/env bash
# Creates or updates the public site's App Service app (issue #330, infra/README.md "Sitio público (Azure App
# Service)") on the maintainer's existing Linux App Service plan, then binds the domain (bind-domain.sh).
# Runs on Dilo's laptop with az logged in:
#   FM_SITE_RG=<group> FM_SITE_PLAN=<plan> FM_SITE_APP=<app> FM_PUBLIC_FEED_TOKEN=<token> infra/site/create-site.sh
# FM_SITE_HOST is the domain (radio.pablodiloreto.com by default). FM_PUBLIC_FEED_TOKEN (at least 32 characters,
# `openssl rand -hex 32`) becomes the app setting the ingest checks, only when the app has none: it is read from the
# environment, written to a mode-600 temporary file for az, and never printed or put on a command line.
# Idempotent: it reads the app and only creates, updates or sets what differs, so a second run changes nothing.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNTIME_CREATE="NODE:26-lts"
RUNTIME_FX="NODE|26-lts"
STARTUP="npm start"

fail() {
  echo "create-site.sh: $*" >&2
  exit 1
}

for var in FM_SITE_RG FM_SITE_PLAN FM_SITE_APP; do
  [[ -n "${!var:-}" ]] || fail "$var is required (infra/README.md, \"Sitio público\")"
done
RG="$FM_SITE_RG"
PLAN="$FM_SITE_PLAN"
APP="$FM_SITE_APP"
TOKEN="${FM_PUBLIC_FEED_TOKEN:-}"
if [[ -n "$TOKEN" && ${#TOKEN} -lt 32 ]]; then
  fail "FM_PUBLIC_FEED_TOKEN is shorter than 32 characters (openssl rand -hex 32)"
fi

# Whether the app exists: only az's "not found" means missing; any other error stops the script, so it never
# creates on a guess.
app_exists() {
  local err
  if err="$(az webapp show -g "$RG" -n "$APP" --output none 2>&1 >/dev/null)"; then return 0; fi
  if [[ "$err" == *NotFound* || "$err" == *"was not found"* || "$err" == *"could not be found"* ]]; then
    return 1
  fi
  fail "az webapp show failed: $err"
}

if app_exists; then
  echo "app $APP: exists"
else
  az webapp create -g "$RG" -p "$PLAN" -n "$APP" --runtime "$RUNTIME_CREATE" --output none
  echo "app $APP: created on plan $PLAN"
fi

# az --output tsv prints booleans as Python does (True/False): compare them lower-cased.
is_true() { [[ "${1,,}" == "true" ]]; }

if is_true "$(az webapp show -g "$RG" -n "$APP" --query httpsOnly --output tsv)"; then
  echo "HTTPS only: yes"
else
  az webapp update -g "$RG" -n "$APP" --https-only true --output none
  echo "HTTPS only: set"
fi

# The site's configuration: one az webapp config set with only the settings that differ.
config_value() {
  az webapp config show -g "$RG" -n "$APP" --query "$1" --output tsv
}
fixes=()
is_true "$(config_value webSocketsEnabled)" || fixes+=(--web-sockets-enabled true)
is_true "$(config_value alwaysOn)" || fixes+=(--always-on true)
[[ "$(config_value linuxFxVersion)" == "$RUNTIME_FX" ]] || fixes+=(--linux-fx-version "$RUNTIME_FX")
[[ "$(config_value minTlsVersion)" == "1.2" ]] || fixes+=(--min-tls-version 1.2)
[[ "$(config_value ftpsState)" == "Disabled" ]] || fixes+=(--ftps-state Disabled)
[[ "$(config_value appCommandLine)" == "$STARTUP" ]] || fixes+=(--startup-file "$STARTUP")
if [[ ${#fixes[@]} -eq 0 ]]; then
  echo "config (WebSockets, always on, Node 26 LTS, TLS 1.2, FTPS off, startup): as wanted"
else
  az webapp config set -g "$RG" -n "$APP" "${fixes[@]}" --output none
  echo "config: set ${fixes[*]}"
fi

# The feed token: only its name is ever read back, and az's answer (which lists every setting's value) is dropped.
if [[ -n "$(az webapp config appsettings list -g "$RG" -n "$APP" --query "[?name=='FM_PUBLIC_FEED_TOKEN'].name" --output tsv)" ]]; then
  echo "FM_PUBLIC_FEED_TOKEN: set in the app (kept)"
elif [[ -n "$TOKEN" ]]; then
  tmp="$(mktemp)"
  trap 'rm -f "$tmp"' EXIT
  chmod 600 "$tmp"
  printf '[{"name":"FM_PUBLIC_FEED_TOKEN","value":"%s","slotSetting":false}]' "$TOKEN" >"$tmp"
  az webapp config appsettings set -g "$RG" -n "$APP" --settings "@$tmp" --output none
  rm -f "$tmp"
  echo "FM_PUBLIC_FEED_TOKEN: set in the app"
else
  echo "warning: FM_PUBLIC_FEED_TOKEN is not set, in the app or here: the site refuses every push until it is (run again with it)" >&2
fi

bash "$HERE/bind-domain.sh"
