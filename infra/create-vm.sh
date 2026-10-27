#!/usr/bin/env bash
# Creates the DiluxOne FM VM in Azure (docs/SPEC.md 8), with SSH open only to the given IP.
# Runs on Dilo's laptop with `az` logged in: infra/create-vm.sh <ssh-ip>
# Idempotent: each resource is looked up first and created only when missing, so running it again is safe.
# A later run with another IP moves the SSH rule to it, so only the newest IP can reach port 22.
set -euo pipefail

SUBSCRIPTION="MVP 2026"
RG=rg-diluxone-fm
LOCATION=eastus
PIP=pip-fm
NSG=nsg-fm
RULE=allow-ssh-dilo
VM=vm-fm
SSH_KEY="${FM_SSH_KEY:-$HOME/.ssh/id_ed25519.pub}"

usage() {
  echo "usage: $0 <ssh-ip>   (an IPv4 address, optionally with /32)" >&2
  exit 2
}

valid_ipv4() {
  local ip="$1" octet
  [[ "$ip" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  for octet in "${BASH_REMATCH[@]:1}"; do
    ((10#$octet <= 255)) || return 1
  done
}

[ $# -eq 1 ] || usage
SOURCE="${1%/32}"
valid_ipv4 "$SOURCE" || usage
[ -r "$SSH_KEY" ] || { echo "missing SSH public key: $SSH_KEY (set FM_SSH_KEY)" >&2; exit 2; }

changed=0
created() {
  echo "created: $1"
  changed=$((changed + 1))
}

az account set --subscription "$SUBSCRIPTION"

if ! az group show -n "$RG" >/dev/null 2>&1; then
  az group create -n "$RG" -l "$LOCATION" >/dev/null
  created "resource group $RG"
fi

if ! az network public-ip show -g "$RG" -n "$PIP" >/dev/null 2>&1; then
  az network public-ip create -g "$RG" -n "$PIP" \
    --sku Standard --version IPv4 --ip-tags RoutingPreference=Internet >/dev/null
  created "public IP $PIP"
fi

# Our own NSG: `az vm create` then adds no SSH-from-anywhere rule, and Azure's default rules deny every other
# inbound connection from the internet.
if ! az network nsg show -g "$RG" -n "$NSG" >/dev/null 2>&1; then
  az network nsg create -g "$RG" -n "$NSG" -l "$LOCATION" >/dev/null
  created "network security group $NSG"
fi

current="$(az network nsg rule show -g "$RG" --nsg-name "$NSG" -n "$RULE" \
  --query sourceAddressPrefix -o tsv 2>/dev/null || true)"
if [ -z "$current" ]; then
  az network nsg rule create -g "$RG" --nsg-name "$NSG" -n "$RULE" \
    --priority 100 --direction Inbound --access Allow --protocol Tcp \
    --source-address-prefixes "$SOURCE" --source-port-ranges '*' \
    --destination-address-prefixes '*' --destination-port-ranges 22 >/dev/null
  created "SSH rule $RULE from $SOURCE"
elif [ "$current" != "$SOURCE" ]; then
  az network nsg rule update -g "$RG" --nsg-name "$NSG" -n "$RULE" \
    --source-address-prefixes "$SOURCE" >/dev/null
  echo "updated: SSH rule $RULE from $current to $SOURCE"
  changed=$((changed + 1))
fi

if ! az vm show -g "$RG" -n "$VM" >/dev/null 2>&1; then
  az vm create -g "$RG" -n "$VM" \
    --size Standard_D2pls_v5 \
    --image Canonical:ubuntu-24_04-lts:server-arm64:latest \
    --public-ip-address "$PIP" --nsg "$NSG" \
    --admin-username dilux --ssh-key-values "$SSH_KEY" \
    --os-disk-size-gb 32 --storage-sku StandardSSD_LRS >/dev/null
  created "VM $VM"
fi

public_ip="$(az network public-ip show -g "$RG" -n "$PIP" --query ipAddress -o tsv)"
echo "public IP: $public_ip"
echo "next: ssh dilux@$public_ip 'sudo bash -s' < infra/provision.sh"
echo "changed: $changed"
