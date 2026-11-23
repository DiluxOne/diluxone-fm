#!/usr/bin/env bash
# Checks a provisioned VM (issue #217's C3 to C5), as root on the VM:
#   sudo bash /opt/diluxone/fm/infra/verify.sh             (every check)
#   sudo bash /opt/diluxone/fm/infra/verify.sh restart     (only some: restart, ports, secrets)
#   bash infra/verify.sh tailscale                          (home target only, never in the default run)
# restart kills each fm-* service's main process, so the stream drops for a few seconds: run it before going live.
# It prints one "ok:" or "FAIL:" line per check and exits 1 when any failed.
# FM_PROVISION_ROOT points it at another root (tests); every command comes from PATH.
set -euo pipefail

R="${FM_PROVISION_ROOT:-}"
R="${R%/}"
UNITS=(fm-xvfb fm-audio fm-scene fm-browser fm-stream fm-round)
FAILED=0

ok() {
  echo "ok: $*"
}

bad() {
  echo "FAIL: $*"
  FAILED=$((FAILED + 1))
}

main_pid() {
  systemctl show -p MainPID --value "$1"
}

now_ms() {
  echo $(($(date +%s%N) / 1000000))
}

# Every fm-* unit active (systemctl is-active with several units succeeds when any one is).
all_active() {
  local unit
  for unit in "${UNITS[@]}"; do
    systemctl is-active --quiet "$unit" || return 1
  done
}

# Waits until every fm-* unit is active again (a dead Xvfb takes Chromium with it), 15 s at most.
settle() {
  local until=$(($(now_ms) + 15000))
  while ! all_active; do
    (($(now_ms) < until)) || return 1
    sleep 0.5
  done
}

# C3: each main process, killed, is back within 10 s (RestartSec=5).
check_restart() {
  local unit pid now start elapsed back
  settle || bad "not every fm-* service is active before the kill test"
  for unit in "${UNITS[@]}"; do
    pid="$(main_pid "$unit")"
    if [[ ! "$pid" =~ ^[1-9][0-9]*$ ]]; then
      bad "$unit: not running"
      continue
    fi
    kill -KILL "$pid"
    start="$(now_ms)"
    back=0
    while elapsed=$(($(now_ms) - start)); ((elapsed <= 10000)); do
      now="$(main_pid "$unit")"
      if [[ "$now" =~ ^[1-9][0-9]*$ && "$now" != "$pid" ]] && systemctl is-active --quiet "$unit"; then
        back=1
        break
      fi
      sleep 0.25
    done
    if [[ "$back" == 1 ]]; then ok "$unit: killed (pid $pid), back in ${elapsed} ms (pid $now)"; else bad "$unit: killed (pid $pid), not back within 10 s"; fi
    settle || bad "$unit: the fm-* services did not all come back after its kill"
  done
}

# C4: nothing listens outside loopback but SSH. ss -tulnH prints "<proto> <state> <recv-q> <send-q> <local> <peer>".
# The DHCP client's UDP 68 on the VM's interface is a client socket, not a service, and is allowed.
check_ports() {
  local proto local_addr rest host port open=0 listening
  if ! listening="$(ss -tulnH)"; then
    bad "ports: ss -tulnH failed, could not check"
    return
  fi
  while read -r proto _ _ _ local_addr rest; do
    [[ -n "$local_addr" ]] || continue
    port="${local_addr##*:}"
    host="${local_addr%:*}"
    host="${host#[}"
    host="${host%]}"
    host="${host%%%*}"
    if [[ "$host" =~ ^127\. || "$host" == ::1 || "$host" == ::ffff:127.* ]]; then continue; fi
    if [[ "$port" == 22 && "$proto" == tcp ]]; then continue; fi
    if [[ "$port" == 68 && "$proto" == udp && "$local_addr" == *%* ]]; then continue; fi
    bad "$proto $local_addr listens outside 127.0.0.1"
    open=$((open + 1))
  done <<<"$listening"
  if [[ "$open" == 0 ]]; then ok "ports: only 22 listens outside 127.0.0.1"; fi
}

# C5: secrets.env is 600 root:root, and diluxone has no sudo.
check_secrets() {
  local secrets="$R/etc/diluxone/secrets.env" perms groups
  perms="$(stat -c '%a %U:%G' "$secrets" 2>/dev/null || echo missing)"
  if [[ "$perms" == "600 root:root" ]]; then ok "secrets.env: 600 root:root"; else bad "secrets.env: $perms, not 600 root:root"; fi
  groups="$(id -nG diluxone 2>/dev/null || echo "no such user")"
  if [[ " $groups " == *" sudo "* || " $groups " == *" admin "* || "$groups" == "no such user" ]]; then
    bad "diluxone: groups $groups"
  elif sudo -l -U diluxone 2>&1 | grep -q "is not allowed to run sudo"; then
    ok "diluxone: no sudo"
  else
    bad "diluxone: sudo -l -U diluxone grants something"
  fi
}

# Home target (issue #325): Windows' `tailscale serve` maps HTTPS port FM_TS_SERVE_PORT (443) to the control
# center on 127.0.0.1, Funnel is off, and a request without Tailscale's login header is refused. Tailscale runs on
# the Windows host, so its CLI is FM_TAILSCALE_BIN (tailscale.exe, through WSL interop).
check_tailscale() {
  local bin="${FM_TAILSCALE_BIN:-tailscale.exe}" port="${FM_TS_SERVE_PORT:-443}" control="${FM_CONTROL_PORT:-8083}" status code
  if ! status="$("$bin" serve status --json 2>/dev/null)"; then
    bad "tailscale: $bin serve status --json failed, could not check"
  else
    status="$(tr -d ' \t\r\n' <<<"$status")"
    if [[ "$status" == *":$port\":{\"Handlers\":{\"/\":{\"Proxy\":\"http://127.0.0.1:$control\"}"* ]]; then
      ok "tailscale: serve maps https port $port to http://127.0.0.1:$control"
    else
      bad "tailscale: no serve mapping of https port $port to http://127.0.0.1:$control"
    fi
    if [[ "$status" == *'"AllowFunnel":{'*':true'* ]]; then bad "tailscale: Funnel is on, the control center would be public"; fi
  fi
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$control/api/config" || true)"
  if [[ "$code" == 403 ]]; then ok "tailscale: a request without the login header gets 403"; else bad "tailscale: a request without the login header got ${code:-no answer}, not 403"; fi
}

checks=("$@")
[[ ${#checks[@]} -gt 0 ]] || checks=(restart ports secrets)
for check in "${checks[@]}"; do
  case "$check" in
    restart) check_restart ;;
    ports) check_ports ;;
    secrets) check_secrets ;;
    tailscale) check_tailscale ;;
    *)
      echo "verify.sh: unknown check $check (restart, ports, secrets, tailscale)" >&2
      exit 2
      ;;
  esac
done

if [[ "$FAILED" -gt 0 ]]; then
  echo "failed: $FAILED"
  exit 1
fi
echo "failed: 0"
