#!/usr/bin/env bash
# Binds the public site's domain (FM_SITE_HOST, radio.pablodiloreto.com by default) to its App Service app with a
# free managed certificate, SNI (issue #330, infra/README.md "Sitio público (Azure App Service)"). create-site.sh
# runs it at its end; it can run alone with the same FM_SITE_RG and FM_SITE_APP.
# Every run prints the two DNS records the maintainer adds by hand at the domain's DNS. Until they exist the hostname
# cannot bind: it says so and exits 0, to be run again once they are in.
# Idempotent: it adds the hostname, creates the certificate and binds it only when missing.
set -euo pipefail

fail() {
  echo "bind-domain.sh: $*" >&2
  exit 1
}

for var in FM_SITE_RG FM_SITE_APP; do
  [[ -n "${!var:-}" ]] || fail "$var is required (infra/README.md, \"Sitio público\")"
done
RG="$FM_SITE_RG"
APP="$FM_SITE_APP"
HOST="${FM_SITE_HOST:-radio.pablodiloreto.com}"
LABEL="${HOST%%.*}"

default_host="$(az webapp show -g "$RG" -n "$APP" --query defaultHostName --output tsv)"
verification="$(az webapp show -g "$RG" -n "$APP" --query customDomainVerificationId --output tsv)"

echo
echo "DNS records for $HOST (add them by hand at the domain's DNS, once):"
echo "  CNAME  $LABEL        →  $default_host"
echo "  TXT    asuid.$LABEL  →  $verification"
echo

hostname_ssl() {
  az webapp config hostname list -g "$RG" --webapp-name "$APP" --query "[?name=='$HOST'].sslState" --output tsv
}

if [[ -n "$(hostname_ssl)" ]]; then
  echo "hostname $HOST: bound"
else
  if ! err="$(az webapp config hostname add -g "$RG" --webapp-name "$APP" --hostname "$HOST" --output none 2>&1)"; then
    echo "hostname $HOST: not bound yet ($err)"
    echo "Add these records and run again: DNS can take a few minutes to answer."
    exit 0
  fi
  echo "hostname $HOST: bound"
fi

thumbprint="$(az webapp config ssl list -g "$RG" --query "[?subjectName=='$HOST'].thumbprint" --output tsv | head -n 1)"
if [[ -n "$thumbprint" ]]; then
  echo "managed certificate for $HOST: exists"
else
  thumbprint="$(az webapp config ssl create -g "$RG" -n "$APP" --hostname "$HOST" --query thumbprint --output tsv)"
  [[ -n "$thumbprint" ]] || fail "az webapp config ssl create returned no certificate for $HOST"
  echo "managed certificate for $HOST: created"
fi

if [[ "$(hostname_ssl)" == "SniEnabled" ]]; then
  echo "certificate binding: SNI"
else
  az webapp config ssl bind -g "$RG" -n "$APP" --certificate-thumbprint "$thumbprint" --ssl-type SNI --output none
  echo "certificate binding: SNI, set"
fi
