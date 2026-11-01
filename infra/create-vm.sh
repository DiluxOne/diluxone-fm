#!/usr/bin/env bash
# Creates the DiluxOne FM VM in Azure (docs/SPEC.md 8): the resource group, the public IP, the NSG that lets
# only one IP reach SSH, and the VM. Runs on Dilo's laptop with az logged in.
# Usage: infra/create-vm.sh <ssh-ip> (an IPv4 address, /32 allowed). FM_SSH_KEY is the public key to install
# (~/.ssh/id_ed25519.pub by default).
# Idempotent: what exists is left as it is, so a second run creates nothing. Run it again with a new IP when
# Dilo's changes: the SSH rule's source becomes that IP, the only one allowed.
set -euo pipefail

RG=rg-diluxone-fm
LOCATION=eastus
PIP=pip-fm
NSG=nsg-fm
RULE=allow-ssh-dilo
VM=vm-fm
SUBSCRIPTION="MVP 2026"
KEY="${FM_SSH_KEY:-$HOME/.ssh/id_ed25519.pub}"
CHANGED=0

fail() {
  echo "create-vm.sh: $*" >&2
  exit 1
}

# The argument is checked before any az call: it becomes the only source allowed on port 22.
IP="${1:-}"
[[ $# -eq 1 ]] || fail "usage: infra/create-vm.sh <ssh-ip>"
IP="${IP%/32}"
[[ "$IP" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || fail "not an IPv4 address: $1"
for octet in "${BASH_REMATCH[@]:1}"; do
  [[ "$octet" =~ ^(0|[1-9][0-9]*)$ && "$octet" -le 255 ]] || fail "not an IPv4 address: $1"
done
[[ -f "$KEY" ]] || fail "no SSH public key at $KEY (set FM_SSH_KEY)"

# Whether a resource exists: only az's "not found" means missing; any other error (login, network, throttling) stops
# the script, so it never creates or deletes on a guess.
exists() {
  local err
  if err="$(az "$@" --output none 2>&1 >/dev/null)"; then return 0; fi
  if [[ "$err" == *NotFound* || "$err" == *"was not found"* || "$err" == *"could not be found"* ]]; then
    return 1
  fi
  fail "az $* failed: $err"
}

created() {
  echo "$1: created"
  CHANGED=$((CHANGED + 1))
}

az account set --subscription "$SUBSCRIPTION"

if exists group show -n "$RG"; then
  echo "resource group $RG: exists"
else
  az group create -n "$RG" -l "$LOCATION" --output none
  created "resource group $RG"
fi

if exists network public-ip show -g "$RG" -n "$PIP"; then
  echo "public IP $PIP: exists"
else
  az network public-ip create -g "$RG" -n "$PIP" \
    --sku Standard --version IPv4 --ip-tags RoutingPreference=Internet --output none
  created "public IP $PIP"
fi

# Our own NSG, so az vm create adds no SSH-from-anywhere rule. Azure's default rules deny every other inbound
# connection from the internet; any other inbound rule found on it is removed.
if exists network nsg show -g "$RG" -n "$NSG"; then
  echo "NSG $NSG: exists"
else
  az network nsg create -g "$RG" -n "$NSG" -l "$LOCATION" --output none
  created "NSG $NSG"
fi

source_now=
if exists network nsg rule show -g "$RG" --nsg-name "$NSG" -n "$RULE"; then
  source_now="$(az network nsg rule show -g "$RG" --nsg-name "$NSG" -n "$RULE" --query sourceAddressPrefix --output tsv)"
fi
if [[ -z "$source_now" ]]; then
  az network nsg rule create -g "$RG" --nsg-name "$NSG" -n "$RULE" \
    --priority 100 --direction Inbound --access Allow --protocol Tcp \
    --source-address-prefixes "$IP" --source-port-ranges '*' \
    --destination-address-prefixes '*' --destination-port-ranges 22 --output none
  created "NSG rule $RULE (TCP 22 from $IP)"
elif [[ "$source_now" != "$IP" ]]; then
  az network nsg rule update -g "$RG" --nsg-name "$NSG" -n "$RULE" --source-address-prefixes "$IP" --output none
  echo "NSG rule $RULE: source $source_now -> $IP"
  CHANGED=$((CHANGED + 1))
else
  echo "NSG rule $RULE: TCP 22 from $IP"
fi
# Read whole first: a failing list stops the script instead of looking like an NSG with no other rule.
inbound="$(az network nsg rule list -g "$RG" --nsg-name "$NSG" --query "[?direction=='Inbound'].name" --output tsv)"
while read -r other; do
  [[ -n "$other" && "$other" != "$RULE" ]] || continue
  az network nsg rule delete -g "$RG" --nsg-name "$NSG" -n "$other" --output none
  echo "NSG rule $other: deleted (only $RULE may let anything in)"
  CHANGED=$((CHANGED + 1))
done <<<"$inbound"

if exists vm show -g "$RG" -n "$VM"; then
  echo "VM $VM: exists"
else
  az vm create -g "$RG" -n "$VM" \
    --size Standard_D2pls_v5 \
    --image Canonical:ubuntu-24_04-lts:server-arm64:latest \
    --public-ip-address "$PIP" --nsg "$NSG" \
    --admin-username dilux --ssh-key-values "$KEY" \
    --os-disk-size-gb 32 --storage-sku StandardSSD_LRS --output none
  created "VM $VM"
fi

address="$(az network public-ip show -g "$RG" -n "$PIP" --query ipAddress --output tsv)"
echo "public IP: $address"
echo "next: ssh dilux@$address 'sudo bash -s' < infra/provision.sh"
echo "changed: $CHANGED"
