#!/usr/bin/env bash
# Provisions the DiluxOne FM VM. Idempotent: a second run changes nothing.
# FM_PROVISION_ROOT points it at another root (tests); systemctl comes from PATH.
set -euo pipefail

ROOT="${FM_PROVISION_ROOT:-/}"
ROOT="${ROOT%/}"

# journald: 30 days of logs at most (YouTube API data rules) and 1G of disk.
journald() {
  local dir="$ROOT/etc/systemd/journald.conf.d"
  local file="$dir/diluxone.conf"
  local want
  want=$'[Journal]\nMaxRetentionSec=30day\nSystemMaxUse=1G'
  if [[ -f "$file" && "$(cat "$file")" == "$want" ]]; then
    echo "journald: drop-in up to date"
    return
  fi
  mkdir -p "$dir"
  printf '%s\n' "$want" > "$file"
  chmod 644 "$file"
  systemctl restart systemd-journald
  echo "journald: drop-in written, journald restarted"
}

journald
