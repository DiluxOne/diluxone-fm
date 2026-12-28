#!/usr/bin/env bash
# Deploys main by itself (#584): fm-deploy.timer starts fm-deploy.service 5 minutes after each run ends, which runs this, as root,
# with no argument. It fetches origin/main (FM_REPO_TOKEN through a GIT_ASKPASS helper, as provision.sh does) and:
#   - held: /etc/diluxone/deploy-hold exists (provision.sh run by hand with a ref other than main): nothing deployed;
#   - unchanged: main is the commit on air, or the commit a rollback refused: nothing deployed;
#   - otherwise it deploys main's newest commit: a backup of the data volume (npm run data:backup, as diluxone), then
#     that commit's own provision.sh with the machine's target flag, then 10 minutes for the radio to prove it is on
#     air (every station's fm-*@<id> services active, its on-air frame younger than 30 s, the music on its sink not
#     silent; #599, each station from /etc/diluxone/stations/<id>.env, read as data), read
#     every 30 s: it passes once all three hold for 5 readings in a row, and else it provisions the commit that was on
#     air again and refuses the new one until main moves past it.
# Root never reads what the controller wrote: it reads only its own files in /etc/diluxone, the root-owned repo,
# systemctl, the frame's mtime (fm-stream's ffmpeg writes it, read without following a link) and ffmpeg's measure of
# the sound. It writes FM_RUN_DIR/deploy-status.json (commits, a commit's subject, times, a result word and the pin)
# for Inicio, as a new file in root's /run renamed into place, so a link planted there is replaced, never followed. It logs to
# journald through stdout: commits, steps, durations and results, never a token. FM_PROVISION_ROOT points it at
# another root (tests); every command comes from PATH. infra/README.md, "Deploys".
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=infra/lib/git-askpass.sh
source "$HERE/lib/git-askpass.sh"

# Everything is in main, so bash has read the whole script before provision.sh checks out another commit over it.
main() {
  R="${FM_PROVISION_ROOT:-}"
  R="${R%/}"
  APP=/opt/diluxone/fm
  SECRETS=/etc/diluxone/secrets.env
  STATE=/etc/diluxone/deploy-state
  HOLD=/etc/diluxone/deploy-hold
  DEPLOYED=/opt/diluxone/.fm-deployed
  RUN=/run/diluxone
  STATUS="$RUN/deploy-status.json"
  # The stations (#599): root's own files, read as data. None (a commit from before them) is the old units.
  STATIONS_DIR=/etc/diluxone/stations
  LOCK=/run/fm-deploy.lock
  SERVICES=(fm-xvfb fm-audio fm-scene fm-browser fm-stream fm-round)
  # The first station, which took the machine's units over, and the keys provision.sh moved into its secrets file.
  FIRST_STATION=mar-de-ajo
  STATION_SECRETS=(YT_STREAM_KEY YT_TEST_STREAM_KEY YT_CLIENT_ID YT_CLIENT_SECRET YT_REFRESH_TOKEN)
  WATCH_PATHS=(fm-browser-restart fm-audio-restart fm-stack-restart)
  # 20 readings, one every 30 s (a 20 s pause and the 10 s sound read): the 10 minutes, counted, not timed.
  READINGS=20
  PAUSE=20
  IN_A_ROW=5
  FRAME_MAX_AGE=30
  SILENT_DB=-60
  SHA_RE='^[0-9a-f]{40}$'
  REF_RE='^[A-Za-z0-9][A-Za-z0-9._/-]*$'
  STARTED="$(date +%s)"

  [[ -n "$R" || "$EUID" -eq 0 ]] || fail "run it as root"
  mkdir -p "$R${LOCK%/*}"
  exec 9>"$R$LOCK"
  flock -w 900 9 || fail "$LOCK is held by another deploy or provision.sh for 15 minutes: nothing deployed"
  WORK="$(mktemp -d)"
  chmod 700 "$WORK"
  trap 'rm -rf "$WORK"' EXIT

  read_state
  ON_AIR="$(sed -n 's/^commit //p' "$R$DEPLOYED" 2>/dev/null | tail -n 1 || true)"
  [[ "$ON_AIR" =~ $SHA_RE ]] || fail "no commit on air in $DEPLOYED: run provision.sh by hand first"
  [[ -n "$TARGET" ]] || fail "no target in $STATE: run provision.sh by hand once (with --home on the home target)"
  [[ -d "$R$APP/.git" ]] || fail "no repository in $APP: run provision.sh by hand first"

  if [[ -e "$R$HOLD" ]]; then
    HOLD_REF="$(head -n 1 "$R$HOLD" | tr -d '\r')"
    # The status shows at most 200 characters of it (schema/deploy-status.schema.json): a longer one holds, unnamed.
    [[ "$HOLD_REF" =~ $REF_RE && ${#HOLD_REF} -le 200 ]] || HOLD_REF=""
    log "held at ${HOLD_REF:-an unreadable ref} ($HOLD): nothing deployed; run provision.sh with main to release it"
    finish held
    return
  fi
  HOLD_REF=""

  [[ -n "$(secret_value FM_REPO_TOKEN)" ]] || fail "FM_REPO_TOKEN is empty in $SECRETS: nothing deployed"
  write_askpass "$WORK"
  remote_git -C "$R$APP" fetch --quiet origin main
  local new
  new="$(git -C "$R$APP" rev-parse FETCH_HEAD)"
  [[ "$new" =~ $SHA_RE ]] || fail "origin/main is not a commit: nothing deployed"
  if [[ "$new" == "$ON_AIR" ]]; then
    log "main is on air (${ON_AIR:0:7}): nothing new"
    finish unchanged
    return
  fi
  if [[ "$new" == "$REFUSED" ]]; then
    log "main is ${new:0:7}, refused by a rollback: waiting until main moves past it"
    finish unchanged
    return
  fi

  log "deploy: ${ON_AIR:0:7} -> ${new:0:7}"
  log "step backup: npm run data:backup"
  if ! backup "${new:0:7}"; then
    log "step backup failed: nothing provisioned"
    finish unchanged
    exit 1
  fi
  log "step provision: ${new:0:7}"
  local ok=1
  if ! provision "$new"; then
    log "step provision failed for ${new:0:7}"
    ok=0
  elif ! health_window; then
    log "step health failed: the radio did not prove it is on air in 10 minutes"
    ok=0
  fi
  if [[ "$ok" == 1 ]]; then
    PREVIOUS="$ON_AIR"
    DEPLOYED_SHA="$new"
    DEPLOYED_AT="$(now_iso)"
    REFUSED=""
    write_state
    finish deployed
    return
  fi
  log "step rollback: ${new:0:7} -> ${ON_AIR:0:7}"
  local back=0
  provision "$ON_AIR" || back=1
  PREVIOUS="$new"
  DEPLOYED_SHA="$ON_AIR"
  DEPLOYED_AT="$(now_iso)"
  REFUSED="$new"
  write_state
  finish rolled_back
  [[ "$back" == 0 ]] || fail "the rollback's provision.sh failed: run sudo bash infra/provision.sh by hand (infra/README.md, \"Deploys\")"
}

fail() {
  echo "deploy.sh: $*" >&2
  exit 1
}

log() {
  echo "deploy.sh: $*"
}

now_iso() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

# A key's value in secrets.env, read as data (never sourced), the last line winning.
secret_value() {
  sed -n "s/^$1=//p" "$R$SECRETS" | tail -n 1 | tr -d '\r'
}

# deploy-state: root's own file, one "<key> <value>" line each, every value checked before it is used.
read_state() {
  TARGET="" PREVIOUS="" REFUSED="" DEPLOYED_SHA="" DEPLOYED_AT=""
  [[ -f "$R$STATE" ]] || return 0
  local key value rest
  while IFS=' ' read -r key value rest || [[ -n "$key" ]]; do
    [[ -n "$key" ]] || continue
    [[ -z "$rest" ]] || fail "$STATE: a line with more than one value: fix or remove the file"
    case "$key" in
      target) [[ "$value" =~ ^(home|vm)$ ]] || fail "$STATE: target is not home or vm: fix the file or run provision.sh by hand"; TARGET="$value" ;;
      previous) [[ "$value" =~ $SHA_RE ]] || fail "$STATE: previous is not a commit"; PREVIOUS="$value" ;;
      refused) [[ "$value" =~ $SHA_RE ]] || fail "$STATE: refused is not a commit"; REFUSED="$value" ;;
      deployed) [[ "$value" =~ $SHA_RE ]] || fail "$STATE: deployed is not a commit"; DEPLOYED_SHA="$value" ;;
      deployed_at) [[ "$value" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || fail "$STATE: deployed_at is not a time"; DEPLOYED_AT="$value" ;;
      *) fail "$STATE: unknown line \"${key//[^A-Za-z0-9_]/?}\"" ;;
    esac
  done <"$R$STATE"
}

# The target line is provision.sh's, read again so a provision that ran meanwhile keeps its word.
write_state() {
  local target="$TARGET" tmp
  target="$(sed -n 's/^target //p' "$R$STATE" 2>/dev/null | tail -n 1 || true)"
  [[ "$target" =~ ^(home|vm)$ ]] || target="$TARGET"
  tmp="$(mktemp "$R$STATE.XXXXXX")"
  {
    printf 'target %s\n' "$target"
    [[ -z "$DEPLOYED_SHA" ]] || printf 'deployed %s\n' "$DEPLOYED_SHA"
    [[ -z "$DEPLOYED_AT" ]] || printf 'deployed_at %s\n' "$DEPLOYED_AT"
    [[ -z "$PREVIOUS" ]] || printf 'previous %s\n' "$PREVIOUS"
    [[ -z "$REFUSED" ]] || printf 'refused %s\n' "$REFUSED"
  } >"$tmp"
  chmod 644 "$tmp"
  mv -fT "$tmp" "$R$STATE"
}

# The data volume's backup, as the service user with the services' secrets (the export's secret check needs them),
# one fixed command: infra/README.md's way of running data:export.
backup() {
  systemd-run --uid=diluxone --pipe --wait --collect -p EnvironmentFile=/etc/diluxone/secrets.env -E FM_DATA_DIR=/var/lib/diluxone /usr/bin/npm --prefix /opt/diluxone/fm run data:backup -- "$1" </dev/null
}

# The commit's own provision.sh, read from git into a root-only file, with the machine's target flag. --deploy tells it
# deploy.sh holds the lock and the pin is not its business; a provision.sh from before #584 takes the commit as its ref.
provision() {
  local sha="$1" file="$WORK/provision-$1.sh" args=()
  git -C "$R$APP" show "$sha:infra/provision.sh" >"$file" || return 1
  chmod 700 "$file"
  before_stations "$file"
  [[ "$TARGET" != home ]] || args+=(--home)
  if grep -q -e '--deploy' "$file"; then args+=(--deploy "$sha"); else args+=("$sha"); fi
  local start
  start="$(date +%s)"
  if bash "$file" "${args[@]}" </dev/null; then
    log "provision.sh ${sha:0:7}: done in $(($(date +%s) - start)) s"
  else
    log "provision.sh ${sha:0:7}: failed after $(($(date +%s) - start)) s"
    return 1
  fi
}

# A commit from before the stations (#599), whose provision.sh installs no template (a rollback over the migration):
# its own fm-* units need the display, the sink and the ports the stations' instances hold, and its fm-stream and
# fm-round read only secrets.env. So every station's instances are stopped and disabled first (their env and secrets
# files stay, and main's provision.sh brings them back when main moves), and the keys the migration moved into the
# first station's secrets file are copied back into secrets.env where it lacks them, never printed.
before_stations() {
  local file="$1" id unit insts=() key value add=() own="$R$STATIONS_DIR/$FIRST_STATION.secrets.env" tmp
  ! grep -qF '@.service' "$file" || return 0
  for id in $(station_ids); do
    [[ "$id" != - ]] || continue
    for unit in "${WATCH_PATHS[@]}"; do insts+=("$unit@$id.path"); done
    for unit in "${SERVICES[@]}"; do insts+=("$unit@$id.service"); done
  done
  if [[ ${#insts[@]} -gt 0 ]]; then
    systemctl disable --now --quiet "${insts[@]}" || true
    log "stations: ${#insts[@]} instances stopped and disabled for a commit from before them"
  fi
  [[ -f "$own" ]] || return 0
  for key in "${STATION_SECRETS[@]}"; do
    grep -q "^$key=" "$R$SECRETS" 2>/dev/null && continue
    value="$(sed -n "s/^$key=//p" "$own" | tail -n 1 | tr -d '\r')"
    [[ -n "$value" ]] && add+=("$key=$value")
  done
  [[ ${#add[@]} -gt 0 ]] || return 0
  tmp="$(mktemp "$R$SECRETS.XXXXXX")"
  chmod 600 "$tmp"
  { cat "$R$SECRETS" 2>/dev/null; printf '%s\n' "${add[@]}"; } >"$tmp"
  mv -f "$tmp" "$R$SECRETS"
  log "stations: ${#add[@]} keys copied back into $SECRETS for a commit from before them"
}

# The stations' ids, one per line: each <id>.env in STATIONS_DIR named like a station id; "-" when there is none (the
# units from before the stations, after a rollback to such a commit).
station_ids() {
  local f id found=0
  for f in "$R$STATIONS_DIR"/*.env; do
    [[ -f "$f" && "$f" != *.secrets.env ]] || continue
    id="${f##*/}"
    id="${id%.env}"
    [[ "$id" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]] || continue
    printf '%s\n' "$id"
    found=1
  done
  [[ "$found" == 1 ]] || printf -- '-\n'
}

# One value of a station's env file, read as data, kept only when it matches $3; else $4 (the value before the stations).
station_value() {
  local v=""
  [[ "$1" == - ]] || v="$(sed -n "s/^$2=//p" "$R$STATIONS_DIR/$1.env" 2>/dev/null | tail -n 1 | tr -d '\r' || true)"
  if [[ "$v" =~ $3 ]]; then printf '%s' "$v"; else printf '%s' "$4"; fi
}

# The six fm-* services of every station, each active.
check_services() {
  local unit down=() id
  for id in $(station_ids); do
    for unit in "${SERVICES[@]}"; do
      [[ "$id" == - ]] || unit="$unit@$id"
      systemctl is-active --quiet "$unit" || down+=("$unit")
    done
  done
  if [[ ${#down[@]} -gt 0 ]]; then
    SAID+=("services: ${down[*]} not active")
    return 1
  fi
  SAID+=("services: active")
}

# Each station's on-air frame, which its fm-stream's ffmpeg writes every 2 s: younger than 30 s. stat reads the path
# itself, never a link's target.
check_frame() {
  local mtime age id frame label status=0
  for id in $(station_ids); do
    frame="$(station_value "$id" FM_ONAIR_FRAME '^/run/diluxone/([a-z0-9-]+/)?onair/frame\.jpg$' "$RUN/onair/frame.jpg")"
    label="frame"
    [[ "$id" == - || "$id" == mar-de-ajo ]] || label="frame $id"
    mtime="$(stat -c %Y "$R$frame" 2>/dev/null || true)"
    if [[ ! "$mtime" =~ ^[0-9]+$ ]]; then
      SAID+=("$label: none")
      status=1
      continue
    fi
    age=$(($(date +%s) - mtime))
    if ((age >= FRAME_MAX_AGE)); then
      SAID+=("$label: ${age} s old")
      status=1
      continue
    fi
    SAID+=("$label: fresh")
  done
  return "$status"
}

# 10 s of what goes on air on each station (its sink's monitor, its fm-stream's own source), read as diluxone, who owns
# the PulseAudio socket: silent when its peak stays under -60 dBFS, or when the read fails. Only a plain number is read.
check_music() {
  local out peak id server sink label status=0
  for id in $(station_ids); do
    server="$(station_value "$id" PULSE_SERVER '^unix:/run/diluxone-pulse(-[a-z0-9-]+)?/native$' unix:/run/diluxone-pulse/native)"
    sink="$(station_value "$id" FM_PULSE_SINK '^fm(-[a-z0-9-]+)?$' fm)"
    label="music"
    [[ "$id" == - || "$id" == mar-de-ajo ]] || label="music $id"
    if ! out="$(timeout 20 runuser -u diluxone -- env PULSE_SERVER="$server" ffmpeg -hide_banner -nostats -f pulse -i "$sink.monitor" -t 10 -af volumedetect -f null - 2>&1 </dev/null)"; then
      SAID+=("$label: no reading")
      status=1
      continue
    fi
    peak="$(sed -n 's/.*max_volume: \(.*\) dB$/\1/p' <<<"$out" | tail -n 1)"
    if [[ ! "$peak" =~ ^-?[0-9]+(\.[0-9]+)?$ ]]; then
      SAID+=("$label: silent")
      status=1
      continue
    fi
    if ! awk -v p="$peak" -v t="$SILENT_DB" 'BEGIN { exit !(p + 0 >= t + 0) }'; then
      SAID+=("$label: silent (${peak} dB)")
      status=1
      continue
    fi
    SAID+=("$label: ${peak} dB")
  done
  return "$status"
}

# The 10 minutes: passes once every check holds for IN_A_ROW readings in a row; fails when the readings end first.
health_window() {
  local i in_a_row=0 good said
  for ((i = 1; i <= READINGS; i++)); do
    sleep "$PAUSE"
    SAID=()
    good=1
    check_services || good=0
    check_frame || good=0
    check_music || good=0
    if [[ "$good" == 1 ]]; then in_a_row=$((in_a_row + 1)); else in_a_row=0; fi
    said="$(printf '%s, ' "${SAID[@]}")"
    log "health $i/$READINGS: ${said%, }"
    if ((in_a_row >= IN_A_ROW)); then
      log "health: on air for $IN_A_ROW readings in a row"
      return 0
    fi
  done
  return 1
}

# The short commit or JSON null.
short_or_null() {
  if [[ -n "$1" ]]; then printf '%s' "${1:0:7}"; fi
}

# FM_RUN_DIR/deploy-status.json for Inicio: the commit on air and its subject, the commit before it, when it was
# deployed, this run's time and result, the pin, and the commit a rollback refused (kept until main moves past it, so
# the controller records a rollback it only reads after the next run). Written as a new file and renamed over the old one.
finish() {
  local result="$1" commit title deployed_at="" tmp
  commit="$(sed -n 's/^commit //p' "$R$DEPLOYED" 2>/dev/null | tail -n 1 || true)"
  [[ "$commit" =~ $SHA_RE ]] || commit="$ON_AIR"
  title="$(git -C "$R$APP" log -1 --format=%s "$commit" 2>/dev/null || true)"
  [[ "$DEPLOYED_SHA" != "$commit" ]] || deployed_at="$DEPLOYED_AT"
  log "result: $result, ${commit:0:7} on air, in $(($(date +%s) - STARTED)) s"
  if [[ ! -d "$R$RUN" ]]; then
    log "no $RUN: the status for Inicio is not written"
    return 0
  fi
  # Written in root's own /run (the same filesystem), then renamed into the service user's folder: root never opens
  # a path there that diluxone could swap for a link in between.
  tmp="$(mktemp "$R${RUN%/*}/.fm-deploy-status.XXXXXX")"
  jq -n \
    --arg result "$result" \
    --arg commit "${commit:0:7}" \
    --arg previous "$(short_or_null "$PREVIOUS")" \
    --arg title "$title" \
    --arg deployedAt "$deployed_at" \
    --arg checkedAt "$(now_iso)" \
    --arg hold "$HOLD_REF" \
    --arg refused "$(short_or_null "$REFUSED")" \
    '{result: $result, commit: $commit, previous: (if $previous == "" then null else $previous end), title: $title[0:120], deployedAt: (if $deployedAt == "" then null else $deployedAt end), checkedAt: $checkedAt, hold: (if $hold == "" then null else $hold end), refused: (if $refused == "" then null else $refused end)}' >"$tmp" || {
    rm -f "$tmp"
    fail "the status for Inicio could not be written"
  }
  chmod 644 "$tmp"
  mv -fT "$tmp" "$R$STATUS"
}

main "$@"
