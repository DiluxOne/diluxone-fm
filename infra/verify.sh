#!/usr/bin/env bash
# Checks a provisioned VM (issue #217's C3 to C5), as root on the VM:
#   sudo bash /opt/diluxone/fm/infra/verify.sh             (every check)
#   sudo bash /opt/diluxone/fm/infra/verify.sh restart     (only some: restart, ports, secrets)
#   bash infra/verify.sh tailscale                          (home target only, never in the default run)
# On the home target, WSL2 on Windows (infra/README.md, "Home trial: WSL2 on Windows"):
#   sudo bash /opt/diluxone/fm/infra/verify.sh home        (keepalive upload ingest ports secrets)
# keepalive reads .wslconfig and powercfg.exe and never writes them; upload and ingest push a test pattern to
# YouTube with YT_TEST_STREAM_KEY, never the live's key, and only while fm-stream is stopped.
# restart kills each fm-* service's main process, so the stream drops for a few seconds: run it before going live.
# It prints one "ok:" or "FAIL:" line per check and exits 1 when any failed.
# FM_PROVISION_ROOT points it at another root (tests); every command comes from PATH, but cmd.exe and powercfg.exe
# fall back to Windows' System32 under FM_WINDIR (/mnt/c/Windows by default): sudo's secure_path drops the Windows
# directories WSL appends to PATH.
set -euo pipefail

R="${FM_PROVISION_ROOT:-}"
R="${R%/}"
UNITS=(fm-xvfb fm-audio fm-scene fm-browser fm-stream fm-round)
INGEST=rtmp://a.rtmp.youtube.com/live2
FAILED=0
HOME_TARGET=0
WINDIR_MNT="${FM_WINDIR:-/mnt/c/Windows}"
WINDIR_MNT="${WINDIR_MNT%/}"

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

# C4: nothing listens outside loopback but SSH (on the VM; at home not even SSH). ss -tulnH prints "<proto> <state> <recv-q> <send-q> <local> <peer>".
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
    if [[ "$HOME_TARGET" == 0 && "$port" == 22 && "$proto" == tcp ]]; then continue; fi
    if [[ "$port" == 68 && "$proto" == udp && "$local_addr" == *%* ]]; then continue; fi
    bad "$proto $local_addr listens outside 127.0.0.1"
    open=$((open + 1))
  done <<<"$listening"
  if [[ "$open" == 0 && "$HOME_TARGET" == 1 ]]; then ok "ports: nothing listens outside 127.0.0.1"; elif [[ "$open" == 0 ]]; then ok "ports: only 22 listens outside 127.0.0.1"; fi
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

# --- the home target (WSL2 on Windows) ------------------------------------------------------------------------

# A Windows executable: from PATH, else from System32 (sudo's secure_path has no /mnt/c); fails when neither has it.
win_exe() {
  local found
  if found="$(command -v "$1" 2>/dev/null)"; then
    echo "$found"
  elif [[ -x "$WINDIR_MNT/System32/$1" ]]; then
    echo "$WINDIR_MNT/System32/$1"
  else
    return 1
  fi
}

# The Windows .wslconfig: FM_WSLCONFIG (tests), else in the Windows profile through cmd.exe and wslpath.
wslconfig_path() {
  if [[ -n "${FM_WSLCONFIG:-}" ]]; then
    echo "$FM_WSLCONFIG"
    return
  fi
  local profile cmd
  cmd="$(win_exe cmd.exe)" || return 1
  profile="$(cd / && "$cmd" /c echo %USERPROFILE% 2>/dev/null | tr -d '\r')" || return 1
  [[ -n "$profile" && "$profile" != "%USERPROFILE%" ]] || return 1
  profile="$(wslpath -u "$profile")" || return 1
  echo "$profile/.wslconfig"
}

# The AC value, in seconds, of one powercfg setting by its GUID: the next to last hex value in its block, the
# last one being DC. Every label is translated ("Power Setting GUID:", "GUID de configuración de energía:"), so
# a block starts at any line with a GUID in it, and only the GUIDs and the hex values are read.
power_ac() {
  awk -v guid="$1" '
    { sub(/\r$/, "") }
    match(tolower($0), /[0-9a-f]+-[0-9a-f]+-[0-9a-f]+-[0-9a-f]+-[0-9a-f]+/) {
      mine = (substr(tolower($0), RSTART, RLENGTH) == guid); if (mine) n = 0; next
    }
    mine && match($0, /0x[0-9a-fA-F]+$/) { values[++n] = substr($0, RSTART + 2) }
    END { if (n >= 2) print values[n - 1] }
  ' <<<"$2"
}

# WSL kept up: vmIdleTimeout=-1 in [wsl2], and Windows never sleeping or hibernating on AC.
check_keepalive() {
  local file found sleep_guid=29f6c1db-86da-48c5-9fdb-f2b67b1f44da hibernate_guid=9d7815a6-7ee4-497e-8888-515a05f02364
  if ! file="$(wslconfig_path)"; then
    bad "keepalive: could not find the Windows profile through cmd.exe and wslpath (on PATH or in $WINDIR_MNT/System32), so no .wslconfig to read"
  elif [[ ! -r "$file" ]]; then
    bad "keepalive: no $file: write [wsl2] vmIdleTimeout=-1 in it, then wsl.exe --shutdown"
  else
    found="$(awk '
      { sub(/\r$/, ""); gsub(/[ \t]/, "") }
      /^[#;]/ { next }
      /^\[/ { section = tolower($0); next }
      section == "[wsl2]" && tolower($0) == "vmidletimeout=-1" { print "yes" }
    ' "$file")"
    if [[ -n "$found" ]]; then ok "keepalive: .wslconfig vmIdleTimeout=-1"; else bad "keepalive: $file has no [wsl2] vmIdleTimeout=-1: add it, then wsl.exe --shutdown"; fi
  fi
  local power name guid fix value powercfg
  if ! powercfg="$(win_exe powercfg.exe)"; then
    bad "keepalive: powercfg.exe is neither on PATH nor in $WINDIR_MNT/System32 (set FM_WINDIR), could not check sleep and hibernate"
    return
  fi
  if ! power="$("$powercfg" /query SCHEME_CURRENT SUB_SLEEP 2>/dev/null)"; then
    bad "keepalive: powercfg.exe /query SCHEME_CURRENT SUB_SLEEP failed, could not check sleep and hibernate"
    return
  fi
  for name in sleep hibernate; do
    if [[ "$name" == sleep ]]; then guid="$sleep_guid" fix="powercfg.exe /change standby-timeout-ac 0"; else guid="$hibernate_guid" fix="powercfg.exe /change hibernate-timeout-ac 0"; fi
    value="$(power_ac "$guid" "$power")"
    if [[ "$name" == hibernate && -z "$value" && "${power,,}" != *"$guid"* ]]; then
      # Windows hides "Hibernate after" from /query while hibernate is off (powercfg.exe /hibernate off).
      ok "keepalive: no hibernate on AC (hibernate is off)"
    elif [[ ! "$value" =~ ^[0-9a-fA-F]+$ ]]; then
      bad "keepalive: could not read $name on AC from powercfg.exe /query SCHEME_CURRENT SUB_SLEEP: run $fix in Windows"
    elif ((16#$value == 0)); then
      ok "keepalive: no $name on AC"
    else
      bad "keepalive: $name on AC after $((16#$value)) s: run $fix in Windows"
    fi
  done
}

# One key from secrets.env, read as data (never sourced), without quotes around it.
secret() {
  local value
  value="$(sed -n "s/^$1=//p" "$R/etc/diluxone/secrets.env" 2>/dev/null | tail -n 1 | tr -d '\r' || true)"
  value="${value#\"}"
  value="${value%\"}"
  printf '%s' "$value"
}

# Why a test push cannot run now, or nothing: the test key set and not the live's, and fm-stream stopped.
# It runs in a subshell, so the caller reads TEST_KEY first.
push_blocked() {
  local live
  live="$(secret YT_STREAM_KEY)"
  if [[ -z "$TEST_KEY" ]]; then
    echo "YT_TEST_STREAM_KEY is empty in secrets.env: add a second stream key from YouTube Studio, not the live's"
  elif [[ "$TEST_KEY" == "$live" ]]; then
    echo "YT_TEST_STREAM_KEY is the live's YT_STREAM_KEY, and a push to it would start the broadcast: use a second key"
  elif systemctl is-active --quiet fm-stream; then
    echo "fm-stream is active, and its own 3 Mbps would skew the result: systemctl stop fm-stream first"
  fi
}

# Pushes a test pattern at the output's settings (720p30 H.264, keyframe every 2 s, AAC 128k) for $1 seconds
# with $2 kbps of video. PUSH_SPEED is the last speed ffmpeg reported; PUSH_ERROR its last error line, the key
# masked. ffmpeg's own output never reaches the terminal as it is.
push() {
  local seconds="$1" video="$2" progress errors status=0
  errors="$(mktemp)"
  progress="$(ffmpeg -hide_banner -nostdin -nostats -loglevel error -progress pipe:1 -re \
    -f lavfi -i testsrc=size=1280x720:rate=30 -f lavfi -i sine=frequency=440:sample_rate=44100 -t "$seconds" \
    -c:v libx264 -preset veryfast -b:v "${video}k" -maxrate "${video}k" -bufsize "$((video * 2))k" -pix_fmt yuv420p -g 60 \
    -c:a aac -b:a 128k -ar 44100 \
    -f flv "$INGEST/$TEST_KEY" 2>"$errors")" || status=$?
  PUSH_SPEED="$(sed -n 's/^speed= *\([0-9.]*\)x.*/\1/p' <<<"$progress" | tail -n 1)"
  PUSH_ERROR="$(tr -d '\r' <"$errors" | grep -v '^$' | tail -n 1 || true)"
  rm -f "$errors"
  PUSH_ERROR="${PUSH_ERROR//"$TEST_KEY"/***}"
  return "$status"
}

# ffmpeg reaches YouTube's ingest and pushes 10 s at the output's bitrate.
check_ingest() {
  local blocked
  TEST_KEY="$(secret YT_TEST_STREAM_KEY)"
  blocked="$(push_blocked)"
  if [[ -n "$blocked" ]]; then
    bad "ingest: $blocked"
  elif push 10 3000; then
    ok "ingest: ffmpeg pushed 10 s at 3128 kbps to $INGEST/***"
  else
    bad "ingest: ffmpeg could not push to $INGEST/***: ${PUSH_ERROR:-no error printed}"
  fi
}

# The line sustains 1.5x the output (4700 kbps with the audio) for 20 s: ffmpeg keeps up in real time. With -re it
# never reports more than 1.00x, and a good line may read 0.99x, so 0.97x (4559 kbps, well over 3128) still passes.
check_upload() {
  local blocked kbps
  TEST_KEY="$(secret YT_TEST_STREAM_KEY)"
  blocked="$(push_blocked)"
  if [[ -n "$blocked" ]]; then
    bad "upload: $blocked"
    return
  fi
  if ! push 20 4572; then
    bad "upload: ffmpeg could not push to $INGEST/***: ${PUSH_ERROR:-no error printed}"
  elif [[ ! "$PUSH_SPEED" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
    bad "upload: ffmpeg reported no speed, could not measure"
  else
    kbps="$(awk -v s="$PUSH_SPEED" 'BEGIN { printf "%.0f", 4700 * s }')"
    if awk -v s="$PUSH_SPEED" 'BEGIN { exit !(s >= 0.97) }'; then
      ok "upload: sustained $kbps of 4700 kbps (speed ${PUSH_SPEED}x), 3128 kbps needed"
    else
      bad "upload: $kbps kbps measured (speed ${PUSH_SPEED}x), 3128 kbps needed and 4700 kbps with the margin"
    fi
  fi
}

# Home target (issue #325, #340): Windows' `tailscale serve` maps HTTPS port FM_TS_SERVE_PORT (443) to the control
# center on 127.0.0.1, FM_TS_SCENE_PORT (8444) to the scene and FM_TS_WS_PORT (8445) to the scene's socket, Funnel
# is off on every port, and a request without Tailscale's login header is refused. Tailscale runs on the Windows
# host, so its CLI is FM_TAILSCALE_BIN (tailscale.exe, through WSL interop).
check_tailscale() {
  local bin="${FM_TAILSCALE_BIN:-tailscale.exe}" control="${FM_CONTROL_PORT:-8083}" status code funnel p
  local -a maps=(
    "${FM_TS_SERVE_PORT:-443}|$control|the control center"
    "${FM_TS_SCENE_PORT:-8444}|${FM_SCENE_PORT:-8080}|the scene"
    "${FM_TS_WS_PORT:-8445}|${FM_WS_PORT:-8081}|the scene's socket"
  )
  if ! status="$("$bin" serve status --json 2>/dev/null)"; then
    bad "tailscale: $bin serve status --json failed, could not check"
  else
    status="$(tr -d ' \t\r\n' <<<"$status")"
    local entry port local_port what
    for entry in "${maps[@]}"; do
      IFS='|' read -r port local_port what <<<"$entry"
      if [[ "$status" == *":$port\":{\"Handlers\":{\"/\":{\"Proxy\":\"http://127.0.0.1:$local_port\"}"* ]]; then
        ok "tailscale: serve maps https port $port to http://127.0.0.1:$local_port ($what)"
      else
        bad "tailscale: no serve mapping of https port $port to http://127.0.0.1:$local_port ($what)"
      fi
    done
    # Every port with Funnel on, named: none of them may be public.
    funnel="$(sed -n 's/.*"AllowFunnel":{\([^}]*\)}.*/\1/p' <<<"$status")"
    for p in $(grep -oE ':[0-9]+":true' <<<"$funnel" | tr -dc '0-9\n'); do
      bad "tailscale: Funnel is on for port $p, it would be public"
    done
  fi
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$control/api/config" || true)"
  if [[ "$code" == 403 ]]; then ok "tailscale: a request without the login header gets 403"; else bad "tailscale: a request without the login header got ${code:-no answer}, not 403"; fi
}

checks=("$@")
[[ ${#checks[@]} -gt 0 ]] || checks=(restart ports secrets)
if [[ " ${checks[*]} " == *" home "* ]]; then
  HOME_TARGET=1
  expanded=()
  for check in "${checks[@]}"; do
    if [[ "$check" == home ]]; then expanded+=(keepalive upload ingest ports secrets); else expanded+=("$check"); fi
  done
  checks=("${expanded[@]}")
fi
for check in "${checks[@]}"; do
  case "$check" in
    restart) check_restart ;;
    ports) check_ports ;;
    secrets) check_secrets ;;
    keepalive) check_keepalive ;;
    upload) check_upload ;;
    ingest) check_ingest ;;
    tailscale) check_tailscale ;;
    *)
      echo "verify.sh: unknown check $check (restart, ports, secrets, keepalive, upload, ingest, tailscale, or home)" >&2
      exit 2
      ;;
  esac
done

if [[ "$FAILED" -gt 0 ]]; then
  echo "failed: $FAILED"
  exit 1
fi
echo "failed: 0"
