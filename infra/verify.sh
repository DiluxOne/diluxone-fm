#!/usr/bin/env bash
# Checks a provisioned VM (issue #217's C3 to C5), as root on the VM:
#   sudo bash /opt/diluxone/fm/infra/verify.sh             (every check: stations restart display pointer ports secrets music deploy)
#   sudo bash /opt/diluxone/fm/infra/verify.sh restart     (only some: stations, restart, display, pointer, ports, secrets, music, deploy)
# stations (#599) prints "ok <station>" for each station whose six fm-*@<station> services are active and whose env
# file holds no secret, else one "FAIL <station>: <what>" line per fault (its ids and states only, never a value).
# It is not in the home run, whose pushes need fm-stream stopped.
# display grabs one frame of the radio's display and fails unless the page fills it (issue #336).
# pointer fails unless fm-stream's ffmpeg (or, while it is stopped, its stream.sh) grabs with -draw_mouse 0 (#369).
#   sudo bash /opt/diluxone/fm/infra/verify.sh onair-frame (never in the default run) fails unless Monitor's on-air
# frame (/run/diluxone/onair/frame.jpg, written by fm-stream's ffmpeg, #392) exists and is younger than 10 s.
#   bash infra/verify.sh tailscale                          (home target only, never in the default run)
# On the home target, WSL2 on Windows (infra/README.md, "Home trial: WSL2 on Windows"):
#   sudo bash /opt/diluxone/fm/infra/verify.sh home        (keepalive bindings upload ingest display pointer ports secrets music deploy)
# keepalive reads .wslconfig and powercfg.exe and never writes them; bindings asks the YouTube API (with the
# YT_CLIENT_* credentials) that no upcoming or active broadcast is bound to YT_TEST_STREAM_KEY's stream and every one
# that is bound uses YT_STREAM_KEY's; upload and ingest push a test pattern to YouTube with YT_TEST_STREAM_KEY, never
# the live's key, only while fm-stream is stopped and only once bindings passed in the same run.
# restart kills each fm-* service's main process, so the stream drops for a few seconds: run it before going live.
# It prints one "ok:" or "FAIL:" line per check and exits 1 when any failed.
# Every station (#599) is checked: each <id>.env in STATIONS_DIR (/etc/diluxone/stations under the root) names one, and
# the unit checks run on its fm-*@<id> instances with its own display, frame and sink. SYSTEMCTL names another systemctl
# (tests).
# FM_PROVISION_ROOT points it at another root, FM_DISPLAY_WAIT at another wait for the page (seconds), and FM_YOUTUBE_TOKEN_URL and FM_YOUTUBE_API_BASE at another Google
# (tests, from the environment only, never secrets.env); every command comes from PATH, but cmd.exe and powercfg.exe
# fall back to Windows' System32 under FM_WINDIR (/mnt/c/Windows by default): sudo's secure_path drops the Windows
# directories WSL appends to PATH.
set -euo pipefail

R="${FM_PROVISION_ROOT:-}"
R="${R%/}"
UNITS=(fm-xvfb fm-audio fm-scene fm-browser fm-stream fm-round)
STATIONS_DIR="${STATIONS_DIR:-$R/etc/diluxone/stations}"
STATIONS_DIR="${STATIONS_DIR%/}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"
FIRST_STATION=mar-de-ajo
INGEST=rtmp://a.rtmp.youtube.com/live2
FAILED=0
HOME_TARGET=0
WINDIR_MNT="${FM_WINDIR:-/mnt/c/Windows}"
WINDIR_MNT="${WINDIR_MNT%/}"
TOKEN_URL="${FM_YOUTUBE_TOKEN_URL:-https://oauth2.googleapis.com/token}"
API_BASE="${FM_YOUTUBE_API_BASE:-https://www.googleapis.com/youtube/v3}"
API_BASE="${API_BASE%/}"
BINDINGS= # "ok" or "failed" once check_bindings ran

ok() {
  echo "ok: $*"
}

bad() {
  echo "FAIL: $*"
  FAILED=$((FAILED + 1))
}

# Every systemctl call goes to SYSTEMCTL (a command, never this function again).
systemctl() {
  command "$SYSTEMCTL" "$@"
}

main_pid() {
  systemctl show -p MainPID --value "$1"
}

# The stations on this machine (#599), one id per line, sorted: each <id>.env in STATIONS_DIR whose name is a station
# id. None (a machine not provisioned since the stations) is mar-de-ajo alone, with its defaults.
station_ids() {
  local f id
  for f in "$STATIONS_DIR"/*.env; do
    [[ -f "$f" && "$f" != *.secrets.env ]] || continue
    id="${f##*/}"
    id="${id%.env}"
    [[ "$id" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]] || continue
    printf '%s\n' "$id"
  done | sort
}
stations() {
  local ids
  ids="$(station_ids)"
  printf '%s\n' "${ids:-$FIRST_STATION}"
}

# One value of a station's env file, read as data (never sourced), the last line winning; $3 when it has none.
station_value() {
  local value
  value="$(sed -n "s/^$2=//p" "$STATIONS_DIR/$1.env" 2>/dev/null | tail -n 1 | tr -d '\r' || true)"
  printf '%s' "${value:-$3}"
}

now_ms() {
  echo $(($(date +%s%N) / 1000000))
}

# Every station's fm-* units active (systemctl is-active with several units succeeds when any one is).
all_active() {
  local unit id
  for id in $(stations); do
    for unit in "${UNITS[@]}"; do
      systemctl is-active --quiet "$unit@$id" || return 1
    done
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
  local unit pid now start elapsed back id
  settle || bad "not every fm-* service is active before the kill test"
  for id in $(stations); do
  for unit in "${UNITS[@]/%/@$id}"; do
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
  done
}

# #599: each station alone, "ok <station>" or "FAIL <station>: fm-stream not active" (one line per fault), so a
# stopped stream names its station. Its env file must hold no secret: only a key's name is printed, never its value.
check_stations() {
  local id unit fault key
  for id in $(stations); do
    fault=0
    for unit in "${UNITS[@]}"; do
      if ! systemctl is-active --quiet "$unit@$id"; then
        echo "FAIL $id: $unit not active"
        fault=1
      fi
    done
    while IFS= read -r key; do
      [[ -n "$key" ]] || continue
      echo "FAIL $id: $key is a secret in $id.env, it belongs in $id.secrets.env"
      fault=1
    done < <(sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' "$STATIONS_DIR/$id.env" 2>/dev/null | grep -E '^(YT_|ANTHROPIC_|FM_REPO_TOKEN|.*(TOKEN|SECRET|PASSWORD|_KEY)$)' | sort -u || true)
    if [[ "$fault" == 0 ]]; then echo "ok $id"; else FAILED=$((FAILED + 1)); fi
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

# The display station $1 draws on: DISPLAY in its env file (provision.sh --home may move mar-de-ajo off a held :99),
# else :99.
radio_display() {
  station_value "$1" DISPLAY :99
}

# The last crop=W:H:X:Y one named cropdetect (cropdetect@<name>) printed in $2, negative values included.
band_crop() {
  grep -F "[cropdetect@$1 " <<<"$2" | grep -oE 'crop=-?[0-9]+:-?[0-9]+:-?[0-9]+:-?[0-9]+' | tail -n 1 | sed 's/^crop=//' || true
}

# One frame of the display, as fm-stream grabs it (no pointer), through cropdetect on two bands of it: the middle
# third of the rows finds the left and right edges of the page, and the middle quarter of the columns its top and
# bottom, so a browser bar across the top (not black) cannot hide the bars at the sides of a page it squeezed. CROP
# is the page as W:H:X:Y, "black" when either band found nothing but black (no page at all), empty when cropdetect
# printed nothing; GRAB_ERROR is ffmpeg's last line. skip=0: cropdetect skips 2 frames by default, and there is one.
grab_crop() {
  local out status=0 cd=limit=8:round=2:reset=0:skip=0 across down
  out="$(ffmpeg -hide_banner -nostdin -nostats -loglevel info -f x11grab -draw_mouse 0 -video_size 1280x720 -i "$1" \
    -filter_complex "[0:v]split[a][b];[a]crop=1280:240:0:240,cropdetect@across=${cd}[across];[b]crop=320:720:480:0,cropdetect@down=${cd}[down]" \
    -map "[across]" -frames:v 1 -f null - -map "[down]" -frames:v 1 -f null - 2>&1)" || status=$?
  GRAB_ERROR="$(tr -d '\r' <<<"$out" | grep -v '^$' | tail -n 1 || true)"
  CROP=""
  across="$(band_crop across "$out")"
  down="$(band_crop down "$out")"
  if [[ "$across" == -* || "$down" == -* ]]; then
    CROP=black
  elif [[ "$across" =~ ^([0-9]+):[0-9]+:([0-9]+):[0-9]+$ ]]; then
    local w="${BASH_REMATCH[1]}" x="${BASH_REMATCH[2]}"
    if [[ "$down" =~ ^[0-9]+:([0-9]+):[0-9]+:([0-9]+)$ ]]; then CROP="$w:${BASH_REMATCH[1]}:$x:${BASH_REMATCH[2]}"; fi
  fi
  return "$status"
}

# Issue #336: the frame on air is the page alone, edge to edge. The letterbox around a page smaller than the display
# is pure black and the scene's night sky is not, so cropdetect with a low limit finds the page. It grabs again for
# up to FM_DISPLAY_WAIT seconds (20) while the page loads after a restart.
check_display() {
  local id
  for id in $(stations); do check_station_display "$id"; done
}
check_station_display() {
  local display until grabbed w h x y bars=() wait="${FM_DISPLAY_WAIT:-20}" label=""
  [[ "$wait" =~ ^[0-9]+$ ]] || wait=20
  display="$(radio_display "$1")"
  [[ "$1" == "$FIRST_STATION" ]] || label=" ($1)"
  until=$(($(now_ms) + wait * 1000))
  while true; do
    grabbed=0
    grab_crop "$display" && grabbed=1
    if [[ "$grabbed" == 1 && "$CROP" == 1280:720:0:0 ]]; then
      ok "display${label}: the page fills 1280x720"
      return
    fi
    (($(now_ms) < until)) || break
    sleep 2
  done
  if [[ "$grabbed" == 0 ]]; then
    bad "display${label}: could not grab $display with ffmpeg: ${GRAB_ERROR:-no error printed}"
  elif [[ "$CROP" == black ]]; then
    bad "display${label}: the frame of $display is black: no page on it (is fm-browser up?)"
  elif [[ "$CROP" =~ ^([0-9]+):([0-9]+):([0-9]+):([0-9]+)$ ]]; then
    w="${BASH_REMATCH[1]}" h="${BASH_REMATCH[2]}" x="${BASH_REMATCH[3]}" y="${BASH_REMATCH[4]}"
    ((x > 0)) && bars+=(left)
    ((x + w < 1280)) && bars+=(right)
    ((y > 0)) && bars+=(top)
    ((y + h < 720)) && bars+=(bottom)
    local IFS=/
    bad "display${label}: the page fills only ${w}x${h} at $x,$y of 1280x720 (black bars: ${bars[*]:-none})"
  else
    bad "display${label}: could not read the frame of $display: ffmpeg's cropdetect printed no crop"
  fi
}

# Whether the ffmpeg arguments in $@ grab the display without the pointer: an input with -f x11grab whose own options,
# from the previous input's -i up to its own -i, hold the pair -draw_mouse 0 (after its -i it belongs to the next input).
grabs_without_pointer() {
  local x11=0 mouse=0 prev="" arg
  for arg in "$@"; do
    if [[ "$prev" == -f && "$arg" == x11grab ]]; then x11=1; fi
    if [[ "$prev" == -draw_mouse && "$arg" == 0 ]]; then mouse=1; fi
    if [[ "$prev" == -i ]]; then
      if [[ "$x11" == 1 && "$mouse" == 1 ]]; then return 0; fi
      x11=0 mouse=0
    fi
    prev="$arg"
  done
  return 1
}

# Issue #369: the pointer never goes on air. With fm-stream running, its main process must be ffmpeg grabbing with
# -draw_mouse 0; stopped, the stream.sh its unit runs must. The command line holds the stream key: it is only tested,
# never printed.
check_pointer() {
  local id
  for id in $(stations); do check_station_pointer "$id"; done
}
check_station_pointer() {
  local pid script="$R/opt/diluxone/fm/infra/stream.sh" line words=() fm_stream="fm-stream@$1"
  local fix="grabs the display with the pointer (no -draw_mouse 0): run provision.sh again"
  pid="$(main_pid "$fm_stream" 2>/dev/null || true)"
  if [[ ! "$pid" =~ ^[1-9][0-9]*$ ]]; then
    if [[ ! -r "$script" ]]; then
      bad "pointer: $fm_stream is stopped, and there is no $script to read: run provision.sh again"
      return
    fi
    while IFS= read -r line || [[ -n "$line" ]]; do
      [[ "$line" == *"-f x11grab"* ]] || continue
      read -ra words <<<"$line"
      if grabs_without_pointer "${words[@]}"; then
        ok "pointer: $fm_stream is stopped; stream.sh grabs without the pointer"
        return
      fi
    done <"$script"
    bad "pointer: $fm_stream is stopped, and stream.sh $fix"
    return
  fi
  local args=()
  if [[ -r "$R/proc/$pid/cmdline" ]]; then mapfile -d '' -t args <"$R/proc/$pid/cmdline" 2>/dev/null || args=(); fi
  if [[ ${#args[@]} -eq 0 ]]; then
    bad "pointer: could not read $fm_stream's command line (pid $pid): run verify.sh pointer again once it is up"
  elif [[ "${args[0]##*/}" != ffmpeg ]]; then
    bad "pointer: $fm_stream's main process (pid $pid) is not ffmpeg: run provision.sh again"
  elif grabs_without_pointer "${args[@]}"; then
    ok "pointer: $fm_stream's ffmpeg grabs the display without the pointer (-draw_mouse 0)"
  else
    bad "pointer: $fm_stream's ffmpeg $fix"
  fi
}

# Issue #392: Monitor shows the frame fm-stream's ffmpeg writes of what it encodes. It must exist and be younger than
# 10 s (one is written every 2 s). Only the file's age is read: never the stream's command line.
check_onair_frame() {
  local id
  for id in $(stations); do check_station_frame "$id"; done
}
check_station_frame() {
  local frame file mtime age
  frame="$(station_value "$1" FM_ONAIR_FRAME /run/diluxone/onair/frame.jpg)"
  file="$R$frame"
  if [[ ! -f "$file" ]]; then
    bad "onair-frame: there is no on-air frame ($frame): fm-stream@$1 is down or runs without FM_ONAIR_FRAME; run provision.sh again"
    return
  fi
  mtime="$(stat -c %Y "$file" 2>/dev/null || echo 0)"
  age=$(($(date +%s) - mtime))
  if ((age <= 10)); then
    ok "onair-frame: $1's on-air frame is ${age} s old"
  else
    bad "onair-frame: the on-air frame is ${age} s old (more than 10 s): fm-stream@$1's ffmpeg stalled; check journalctl -u fm-stream@$1"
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

# One key from secrets.env, then from mar-de-ajo's own secrets file (#599: its stream keys and channel credentials),
# the later winning, as systemd loads them; read as data (never sourced), without quotes around it.
secret() {
  local value
  value="$(cat "$R/etc/diluxone/secrets.env" "$STATIONS_DIR/$FIRST_STATION.secrets.env" 2>/dev/null | sed -n "s/^$1=//p" | tail -n 1 | tr -d '\r' || true)"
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
  elif systemctl is-active --quiet "fm-stream@$FIRST_STATION"; then
    echo "fm-stream@$FIRST_STATION is active, and its own 3 Mbps would skew the result: systemctl stop fm-stream@$FIRST_STATION first"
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

# Form-encodes $1 (RFC 3986's unreserved characters stay), in bash only: no secret on a command line.
urlencode() {
  local text="$1" out="" c i
  local LC_ALL=C
  for ((i = 0; i < ${#text}; i++)); do
    c="${text:i:1}"
    if [[ "$c" == [A-Za-z0-9._~-] ]]; then out+="$c"; else out+="$(printf '%%%02X' "'$c")"; fi
  done
  printf '%s' "$out"
}

# $1 with every secret the bindings check holds masked, for an error line.
mask_secrets() {
  local text="$1" value
  for value in "${MASK[@]}"; do
    if [[ -n "$value" ]]; then text="${text//"$value"/***}"; fi
  done
  printf '%s' "$text"
}

# One YouTube Data API GET ($1 the path and query): the access token goes to curl in a header on stdin, never in
# argv. The body on stdout; curl's last error line, masked, in API_ERROR.
api_get() {
  local errors body status=0
  errors="$(mktemp)"
  body="$(printf 'Authorization: Bearer %s\n' "$ACCESS" | curl -fsS --header @- "$API_BASE/$1" 2>"$errors")" || status=$?
  API_ERROR="$(mask_secrets "$(tr -d '\r' <"$errors" | grep -v '^$' | tail -n 1 || true)")"
  rm -f "$errors"
  [[ "$status" == 0 ]] || return "$status"
  printf '%s' "$body"
}

# The test push must never reach a public live (issue #343): with the YouTube credentials, no upcoming or active
# broadcast may be bound to YT_TEST_STREAM_KEY's stream, and every one that is bound must use YT_STREAM_KEY's. It
# fails closed: whatever it cannot read is a FAIL, and upload and ingest then push nothing. Keys are only compared,
# never printed; the output names broadcasts and streams by title and id.
check_bindings() {
  BINDINGS=failed
  local live test_key client_id client_secret refresh name missing=() errors body token_json status=0
  live="$(secret YT_STREAM_KEY)"
  test_key="$(secret YT_TEST_STREAM_KEY)"
  client_id="$(secret YT_CLIENT_ID)"
  client_secret="$(secret YT_CLIENT_SECRET)"
  refresh="$(secret YT_REFRESH_TOKEN)"
  for name in YT_STREAM_KEY YT_TEST_STREAM_KEY YT_CLIENT_ID YT_CLIENT_SECRET YT_REFRESH_TOKEN; do
    case "$name" in
      YT_STREAM_KEY) [[ -n "$live" ]] || missing+=("$name") ;;
      YT_TEST_STREAM_KEY) [[ -n "$test_key" ]] || missing+=("$name") ;;
      YT_CLIENT_ID) [[ -n "$client_id" ]] || missing+=("$name") ;;
      YT_CLIENT_SECRET) [[ -n "$client_secret" ]] || missing+=("$name") ;;
      YT_REFRESH_TOKEN) [[ -n "$refresh" ]] || missing+=("$name") ;;
    esac
  done
  if [[ ${#missing[@]} -gt 0 ]]; then
    printf -v name '%s, ' "${missing[@]}"
    bad "bindings: ${name%, } empty in secrets.env: the check needs the stream keys and the YouTube credentials (infra/README.md, \"The secrets\")"
    return
  fi
  MASK=("$live" "$test_key" "$client_id" "$client_secret" "$refresh")
  if [[ "$test_key" == "$live" ]]; then
    bad "bindings: YT_TEST_STREAM_KEY is the live's YT_STREAM_KEY: use a second key"
    return
  fi

  # The access token: the form on stdin, never on a command line.
  errors="$(mktemp)"
  token_json="$(printf 'client_id=%s&client_secret=%s&refresh_token=%s&grant_type=refresh_token' \
    "$(urlencode "$client_id")" "$(urlencode "$client_secret")" "$(urlencode "$refresh")" |
    curl -fsS --data-binary @- "$TOKEN_URL" 2>"$errors")" || status=$?
  API_ERROR="$(mask_secrets "$(tr -d '\r' <"$errors" | grep -v '^$' | tail -n 1 || true)")"
  rm -f "$errors"
  ACCESS=""
  if [[ "$status" == 0 ]]; then ACCESS="$(jq -r '.access_token // empty' <<<"$token_json" 2>/dev/null || true)"; fi
  if [[ -z "$ACCESS" ]]; then
    bad "bindings: could not get an access token from $TOKEN_URL with YT_CLIENT_ID, YT_CLIENT_SECRET and YT_REFRESH_TOKEN: ${API_ERROR:-no token in the answer}"
    return
  fi
  MASK+=("$ACCESS")

  # The channel's streams: "<id> US <key> US <title>" each, the keys compared here and never printed.
  local streams id key title test_id="" live_id=""
  declare -A stream_title=()
  if ! body="$(api_get "liveStreams?part=id,snippet,cdn&mine=true&maxResults=50")" ||
    ! streams="$(jq -r "$FIELDS" --argjson paths '[["id"], ["cdn", "ingestionInfo", "streamName"], ["snippet", "title"]]' <<<"$body" 2>/dev/null)"; then
    bad "bindings: could not list the channel's streams: ${API_ERROR:-the answer is not JSON}"
    return
  fi
  while IFS=$'\x1f' read -r id key title; do
    [[ -n "$id" ]] || continue
    stream_title["$id"]="$title"
    if [[ "$key" == "$test_key" ]]; then test_id="$id"; fi
    if [[ "$key" == "$live" ]]; then live_id="$id"; fi
  done <<<"$streams"
  if [[ -z "$test_id" ]]; then
    bad "bindings: YT_TEST_STREAM_KEY is not one of the channel's streams: the credentials may be another channel's, or the key was deleted in YouTube Studio"
    return
  fi
  if [[ -z "$live_id" ]]; then
    bad "bindings: YT_STREAM_KEY is not one of the channel's streams: the credentials may be another channel's, or the key was deleted in YouTube Studio"
    return
  fi

  # Every upcoming and active broadcast: "<id> US <bound stream id> US <title>" each.
  local state broadcasts bound wrong=0 on_live=0
  for state in upcoming active; do
    if ! body="$(api_get "liveBroadcasts?part=id,snippet,contentDetails&broadcastStatus=$state&maxResults=50")" ||
      ! broadcasts="$(jq -r "$FIELDS" --argjson paths '[["id"], ["contentDetails", "boundStreamId"], ["snippet", "title"]]' <<<"$body" 2>/dev/null)"; then
      bad "bindings: could not list the channel's $state broadcasts: ${API_ERROR:-the answer is not JSON}"
      return
    fi
    while IFS=$'\x1f' read -r id bound title; do
      [[ -n "$id" && -n "$bound" ]] || continue
      if [[ "$bound" == "$test_id" ]]; then
        bad "bindings: broadcast \"$title\" ($id) is bound to YT_TEST_STREAM_KEY's stream: unbind it in YouTube Studio before pushing"
        wrong=$((wrong + 1))
      elif [[ "$bound" != "$live_id" ]]; then
        bad "bindings: the radio's broadcast \"$title\" ($id) is bound to stream \"${stream_title[$bound]:-$bound}\", not YT_STREAM_KEY's"
        wrong=$((wrong + 1))
      else
        on_live=$((on_live + 1))
      fi
    done <<<"$broadcasts"
  done
  if [[ "$wrong" != 0 ]]; then return 0; fi
  BINDINGS=ok
  if [[ "$on_live" == 0 ]]; then
    ok "bindings: no broadcast bound yet; none to the test key's"
  else
    ok "bindings: $on_live broadcast(s) bound to YT_STREAM_KEY's stream, none to the test key's"
  fi
}

# One line per item of an API list: the values at $paths, joined by the unit separator (US, never whitespace, so an
# empty field stays a field for read), each with its control characters made spaces.
# shellcheck disable=SC2016 # jq's own variables, not the shell's
FIELDS='.items[]? as $item | [$paths[] as $path | ($item | getpath($path) // "" | tostring | gsub("[[:cntrl:]]"; " "))] | join("\u001f")'

# Whether the bindings passed in this run; it runs the check first when it has not run yet.
bindings_passed() {
  [[ -n "$BINDINGS" ]] || check_bindings
  [[ "$BINDINGS" == ok ]]
}

# ffmpeg reaches YouTube's ingest and pushes 10 s at the output's bitrate.
check_ingest() {
  local blocked
  TEST_KEY="$(secret YT_TEST_STREAM_KEY)"
  blocked="$(push_blocked)"
  if [[ -n "$blocked" ]]; then
    bad "ingest: $blocked"
  elif ! bindings_passed; then
    bad "ingest: skipped: bindings failed"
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
  if ! bindings_passed; then
    bad "upload: skipped: bindings failed"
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
  # mar-de-ajo's ports (#599), from its env file unless the environment names others.
  local bin="${FM_TAILSCALE_BIN:-tailscale.exe}" control status code funnel p
  control="${FM_CONTROL_PORT:-$(station_value "$FIRST_STATION" FM_CONTROL_PORT 8083)}"
  local -a maps=(
    "${FM_TS_SERVE_PORT:-443}|$control|the control center"
    "${FM_TS_SCENE_PORT:-8444}|${FM_SCENE_PORT:-$(station_value "$FIRST_STATION" FM_SCENE_PORT 8080)}|the scene"
    "${FM_TS_WS_PORT:-8445}|${FM_WS_PORT:-$(station_value "$FIRST_STATION" FM_WS_PORT 8081)}|the scene's socket"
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

# The music watchdog's restarts (#347), one pair per step of the on-air ladder (#414): each station's path units
# enabled and watching, each template service running only its fixed restart of its own station's units (#599) within
# its start limit, and a stream that only Wants= the browser.
check_music() {
  local dir="$R/etc/systemd/system" step units what id sink pulse
  for step in browser audio stack; do
    case "$step" in
      browser) units="fm-browser@%i.service fm-stream@%i.service" what="fm-browser and then fm-stream" ;;
      audio) units="fm-audio@%i.service fm-browser@%i.service fm-stream@%i.service" what="fm-audio, fm-browser and then fm-stream" ;;
      stack) units="fm-xvfb@%i.service fm-audio@%i.service fm-browser@%i.service fm-stream@%i.service" what="fm-xvfb, fm-audio, fm-browser and then fm-stream" ;;
    esac
    for id in $(stations); do
      if systemctl is-enabled --quiet "fm-$step-restart@$id.path" && systemctl is-active --quiet "fm-$step-restart@$id.path"; then
        ok "music: fm-$step-restart@$id.path is enabled and watching"
      else
        bad "music: fm-$step-restart@$id.path is not enabled and active: run provision.sh again"
      fi
    done
    if grep -qx "ExecStart=/usr/bin/systemctl restart $units" "$dir/fm-$step-restart@.service" 2>/dev/null &&
      grep -qx 'StartLimitBurst=2' "$dir/fm-$step-restart@.service" && grep -qx 'StartLimitIntervalSec=900' "$dir/fm-$step-restart@.service"; then
      ok "music: fm-$step-restart@.service restarts its station's $what, at most 2 times in 15 minutes"
    else
      bad "music: fm-$step-restart@.service is missing or not the repo's: run provision.sh again"
    fi
  done
  if grep -q '^Requires=.*fm-browser' "$dir/fm-stream@.service" 2>/dev/null; then
    bad "music: fm-stream@.service Requires= fm-browser, not the repo's Wants=: run provision.sh again"
  else
    ok "music: fm-stream@.service only Wants= the browser"
  fi
  # What goes on air (#359): each station's controller reads its sink's monitor through its fm-audio's socket.
  for id in $(stations); do
    sink="$(station_value "$id" FM_PULSE_SINK)"
    pulse="$(station_value "$id" FM_PULSE_DIR)"
    if [[ -n "$sink" && -n "$pulse" ]] && grep -qx "EnvironmentFile=/etc/diluxone/stations/%i.env" "$dir/fm-round@.service" 2>/dev/null &&
      [[ "$(station_value "$id" PULSE_SERVER)" == "unix:$pulse/native" && "$(station_value "$id" FM_ONAIR_DEVICE)" == "$sink.monitor" ]]; then
      ok "music: fm-round@$id reads the on-air level from $sink.monitor"
    else
      bad "music: fm-round@$id does not read the on-air level (PULSE_SERVER, FM_ONAIR_DEVICE): run provision.sh again"
    fi
  done
}

# The deploy (#584): the timer enabled and active, and its service running only infra/deploy.sh.
check_deploy() {
  local dir="$R/etc/systemd/system"
  if systemctl is-enabled --quiet fm-deploy.timer && systemctl is-active --quiet fm-deploy.timer &&
    grep -qx 'OnUnitInactiveSec=5min' "$dir/fm-deploy.timer" 2>/dev/null; then
    ok "deploy: fm-deploy.timer is enabled and active, 5 minutes after each run"
  else
    bad "deploy: fm-deploy.timer is not enabled and active: run provision.sh again"
  fi
  if [[ "$(grep '^Exec' "$dir/fm-deploy.service" 2>/dev/null || true)" == 'ExecStart=/opt/diluxone/fm/infra/deploy.sh' ]]; then
    ok "deploy: fm-deploy.service runs only infra/deploy.sh"
  else
    bad "deploy: fm-deploy.service is missing or not the repo's: run provision.sh again"
  fi
}

checks=("$@")
[[ ${#checks[@]} -gt 0 ]] || checks=(stations restart display pointer ports secrets music deploy)
if [[ " ${checks[*]} " == *" home "* ]]; then
  HOME_TARGET=1
  expanded=()
  for check in "${checks[@]}"; do
    if [[ "$check" == home ]]; then expanded+=(keepalive bindings upload ingest display pointer ports secrets music deploy); else expanded+=("$check"); fi
  done
  checks=("${expanded[@]}")
fi
for check in "${checks[@]}"; do
  case "$check" in
    stations) check_stations ;;
    restart) check_restart ;;
    display) check_display ;;
    pointer) check_pointer ;;
    onair-frame) check_onair_frame ;;
    ports) check_ports ;;
    secrets) check_secrets ;;
    keepalive) check_keepalive ;;
    bindings) check_bindings ;;
    upload) check_upload ;;
    ingest) check_ingest ;;
    tailscale) check_tailscale ;;
    music) check_music ;;
    deploy) check_deploy ;;
    *)
      echo "verify.sh: unknown check $check (stations, restart, display, pointer, ports, secrets, music, deploy, keepalive, bindings, upload, ingest, tailscale, onair-frame, or home)" >&2
      exit 2
      ;;
  esac
done

if [[ "$FAILED" -gt 0 ]]; then
  echo "failed: $FAILED"
  exit 1
fi
echo "failed: 0"
