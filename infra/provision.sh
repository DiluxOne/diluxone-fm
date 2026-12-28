#!/usr/bin/env bash
# Provisions the DiluxOne FM VM (docs/SPEC.md 4.3 and 8): packages, Node.js 26, Chromium, the diluxone user,
# /etc/diluxone/secrets.env, the repo and the fm-* services. Runs on the VM as root:
#   ssh dilux@<ip> 'sudo bash -s' < infra/provision.sh            (main)
#   ssh dilux@<ip> 'sudo bash -s -- <ref>' < infra/provision.sh   (a branch, tag or commit)
# Or on the home target, WSL2 Ubuntu with systemd (infra/README.md, "Home trial: WSL2 on Windows"):
#   sudo bash infra/provision.sh --home [ref]
# Run by hand with a ref other than main (a branch, a tag or a commit), it pins the radio there: it writes the ref to
# /etc/diluxone/deploy-hold and infra/deploy.sh deploys nothing while that file exists; with main, or no ref, it removes
# it (#584). It records the target (home or vm) in /etc/diluxone/deploy-state for deploy.sh, and takes
# /run/fm-deploy.lock, waiting up to 15 minutes for a deploy in progress. infra/deploy.sh calls it as
# `provision.sh [--home] --deploy <commit>`: it then holds the lock itself and the pin is not touched.
# --home checks first that systemd is PID 1, skips the AppArmor profile (WSL2's kernel has no AppArmor) and picks the
# X display (/etc/diluxone/display.env: another app may already hold :99); everything else is the VM's, call for call.
# Idempotent: a second run changes nothing and ends with "changed: 0". It never installs Claude Code: production
# runs the api engine (docs/security/audit-2026-10.md, F-16).
# The repository is private: git gets FM_REPO_TOKEN (a fine-grained, read-only token) from secrets.env through a
# GIT_ASKPASS helper, so the token is never on a command line, in an environment, in a remote URL or in .git/config.
# FM_PROVISION_ROOT points it at another root (tests); every command comes from PATH.
set -euo pipefail

# A station's id (#599): no slash, no dot, so it can never name another station's files or units.
STATION_ID='^[a-z0-9][a-z0-9-]{0,31}$'
# mar-de-ajo, the first station, keeps the machine's values from before the stations: display :99 (or display.env's on the
# home target), the sink fm, /run/diluxone-pulse, ports 8080, 8081 and 8083, the frame in /run/diluxone/onair and the
# data volume itself.
FIRST_STATION=mar-de-ajo

# Everything is in main, so bash has read the whole script before a command can read stdin (bash -s).
main() {
  R="${FM_PROVISION_ROOT:-}"
  R="${R%/}"
  HOME_TARGET=0
  DEPLOY=0
  STATION=
  NO_SYSTEMCTL=0
  local commit=
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --home) HOME_TARGET=1 ;;
      # Called by deploy.sh (#584): a full commit only.
      --deploy)
        DEPLOY=1
        commit="${2:-}"
        [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || fail "--deploy takes a full commit"
        shift
        ;;
      # One station to add or refresh (#599), after the machine-wide part.
      --station)
        STATION="${2:-}"
        [[ "$STATION" =~ $STATION_ID ]] || fail "not a station id: ${STATION:0:40} (a-z, 0-9 and -, starting with a letter or digit, 32 at most)"
        shift
        ;;
      # Writes every file and calls no systemctl (the tests).
      --no-systemctl) NO_SYSTEMCTL=1 ;;
      *) break ;;
    esac
    shift
  done
  REF="${1:-main}"
  if [[ "$DEPLOY" == 1 ]]; then REF="$commit"; fi
  REPO_URL=https://github.com/DiluxOne/diluxone-fm
  APP=/opt/diluxone/fm
  BROWSERS=/opt/diluxone/browsers
  DATA=/var/lib/diluxone
  # The machine's runtime folder (#504): the watchdog's trigger files, never on the data volume.
  RUN=/run/diluxone
  TMPFILES=/etc/tmpfiles.d/diluxone.conf
  SECRETS=/etc/diluxone/secrets.env
  # The display the home target picked before the stations (#599): folded into mar-de-ajo's env file, then removed.
  DISPLAY_ENV=/etc/diluxone/display.env
  # The stations (#599): one <id>.env (no secret, root's, 644) and one <id>.secrets.env (600) each, under the root.
  STATIONS_DIR="${STATIONS_DIR:-/etc/diluxone/stations}"
  STATIONS_DIR="/${STATIONS_DIR#/}"
  STATIONS_DIR="${STATIONS_DIR%/}"
  # The secrets that belong to one station: its stream keys and its channel's credentials.
  STATION_SECRETS=(YT_STREAM_KEY YT_TEST_STREAM_KEY YT_CLIENT_ID YT_CLIENT_SECRET YT_REFRESH_TOKEN)
  # The home target's drop-in for fm-round: FM_TARGET=home, so its default infra rates are 0 (#339).
  TARGET_DROP_IN=/etc/systemd/system/fm-round@.service.d/target.conf
  # Its place before the stations (#599), removed.
  OLD_TARGET_DROP_IN=/etc/systemd/system/fm-round.service.d/target.conf
  USER_NAME=diluxone
  PACKAGES=(xvfb pulseaudio ffmpeg jq git unattended-upgrades)
  # The services of a station (#599), each a template run once per station as <unit>@<station>.
  UNITS=(fm-xvfb fm-audio fm-scene fm-browser fm-stream fm-round)
  # The units from before the stations (#599): stopped, disabled and removed by the migration to the templates.
  OLD_UNITS=(fm-xvfb.service fm-audio.service fm-scene.service fm-browser.service fm-stream.service fm-round.service
    fm-browser-restart.path fm-browser-restart.service fm-audio-restart.path fm-audio-restart.service
    fm-stack-restart.path fm-stack-restart.service)
  # The music watchdog's restarts (#347), one pair per step of the on-air ladder (#414): a path unit, enabled, and the
  # root oneshot it starts, each a template per station too (#599).
  WATCH_PATHS=(fm-browser-restart fm-audio-restart fm-stack-restart)
  WATCH_UNITS=(fm-browser-restart@.path fm-browser-restart@.service fm-audio-restart@.path fm-audio-restart@.service fm-stack-restart@.path fm-stack-restart@.service)
  # The deploy (#584): a timer, enabled, and the root oneshot it starts (infra/deploy.sh).
  DEPLOY_TIMER=fm-deploy.timer
  DEPLOY_UNITS=(fm-deploy.service fm-deploy.timer)
  DEPLOYED=/opt/diluxone/.fm-deployed
  # infra/deploy.sh's files (#584): the pin, root's own state and the lock both scripts take.
  HOLD=/etc/diluxone/deploy-hold
  DEPLOY_STATE=/etc/diluxone/deploy-state
  LOCK=/run/fm-deploy.lock
  CHANGED=0
  WANT=

  [[ -n "$R" || "$EUID" -eq 0 ]] || fail "run it as root (sudo bash -s < infra/provision.sh)"
  [[ "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || fail "not a git ref: $REF"
  if [[ "$HOME_TARGET" == 1 && ! -d "$R/run/systemd/system" ]]; then
    fail "systemd is not running as PID 1: add \"[boot]\" and \"systemd=true\" to /etc/wsl.conf, run \"wsl.exe --shutdown\" in Windows, open Ubuntu again and run this again"
  fi
  if [[ "$DEPLOY" == 0 ]]; then
    mkdir -p "$R${LOCK%/*}"
    exec 9>"$R$LOCK"
    flock -w 900 9 || fail "$LOCK is held by a deploy for 15 minutes: run this again once it ends (journalctl -u fm-deploy)"
  fi

  journald
  packages
  nodejs
  service_user
  secrets
  deploy_files
  repo
  chromium
  target
  library_migrate
  stations
  units
  echo "changed: $CHANGED"
}

fail() {
  echo "provision.sh: $*" >&2
  exit 1
}

# systemctl, or nothing with --no-systemctl (the tests): every check then reads as enabled and active.
sc() {
  [[ "$NO_SYSTEMCTL" == 1 ]] && return 0
  systemctl "$@"
}

changed() {
  echo "$1"
  CHANGED=$((CHANGED + 1))
}

# Mode and owner of a path, set only when they differ.
fix_perms() {
  local path="$1" mode="$2" owner="$3"
  if [[ "$(stat -c %a "$R$path")" != "$mode" ]]; then
    chmod "$mode" "$R$path"
    changed "$path: mode $mode"
  fi
  if [[ "$(stat -c %U:%G "$R$path")" != "$owner" ]]; then
    chown "$owner" "$R$path"
    changed "$path: owner $owner"
  fi
}

ensure_dir() {
  local path="$1" mode="$2" owner="$3"
  if [[ ! -d "$R$path" ]]; then
    mkdir -p "$R$path"
    changed "$path: created"
  fi
  fix_perms "$path" "$mode" "$owner"
}

# Every file write goes through here: it compares, writes only what differs and counts it. INSTALLED says
# whether the content changed.
install_file() {
  local src="$1" path="$2" mode="$3" owner="$4"
  INSTALLED=0
  if ! cmp -s "$src" "$R$path"; then
    mkdir -p "$(dirname "$R$path")"
    # A new file starts at 600, never readable by others before its mode is set.
    (umask 077 && cat "$src" > "$R$path")
    INSTALLED=1
    changed "$path: written"
  fi
  fix_perms "$path" "$mode" "$owner"
}

# Applies a file just written (INSTALLED=1). When that fails the file is taken back, so the next run writes it
# and applies it again instead of finding it in place and skipping it.
apply_or_undo() {
  local path="$1"
  shift
  if ! "$@"; then
    rm -f "$R$path"
    fail "$* failed: $path taken back, run provision.sh again"
  fi
}

# A file's content from a string.
install_text() {
  local text="$1" tmp
  shift
  tmp="$(mktemp)"
  printf '%s\n' "$text" > "$tmp"
  install_file "$tmp" "$@"
  rm -f "$tmp"
}

# journald: 30 days of logs at most (YouTube API data rules) and 1G of disk.
journald() {
  install_text $'[Journal]\nMaxRetentionSec=30day\nSystemMaxUse=1G' /etc/systemd/journald.conf.d/diluxone.conf 644 root:root
  if [[ "$INSTALLED" == 1 ]]; then
    apply_or_undo /etc/systemd/journald.conf.d/diluxone.conf sc restart systemd-journald
    echo "journald: restarted"
  fi
}

installed() {
  [[ "$(dpkg-query -W -f='${Status}' "$1" 2>/dev/null || true)" == "install ok installed" ]]
}

packages() {
  local missing=() pkg
  for pkg in "${PACKAGES[@]}"; do
    installed "$pkg" || missing+=("$pkg")
  done
  if [[ ${#missing[@]} -eq 0 ]]; then
    echo "packages: installed"
    return
  fi
  DEBIAN_FRONTEND=noninteractive apt-get update -q </dev/null
  DEBIAN_FRONTEND=noninteractive apt-get install -yq "${missing[@]}" </dev/null
  changed "packages: installed ${missing[*]}"
}

# Node.js 26 LTS, 26.13.1 or later, from NodeSource: Ubuntu 24.04's nodejs is 18, too old for type stripping. No Node,
# Node 22 or an older 26 is moved to the newest 26.x; an up-to-date one is left alone.
nodejs() {
  local current
  current="$(node -v 2>/dev/null || true)"
  if [[ "$current" =~ ^v26\.([0-9]+)\.([0-9]+)$ ]] &&
    ((BASH_REMATCH[1] > 13 || (BASH_REMATCH[1] == 13 && BASH_REMATCH[2] >= 1))); then
    echo "node: $current"
    return
  fi
  local setup
  setup="$(mktemp)"
  curl -fsSL https://deb.nodesource.com/setup_26.x -o "$setup"
  bash "$setup" </dev/null
  rm -f "$setup"
  DEBIAN_FRONTEND=noninteractive apt-get install -yq nodejs </dev/null
  changed "node: installed $(node -v) from NodeSource"
}

# The services' user: a system user with no sudo, and linger so its runtime directory exists without a login.
service_user() {
  if id -u "$USER_NAME" >/dev/null 2>&1; then
    echo "user $USER_NAME: exists"
  else
    useradd --system --user-group --create-home --home-dir "/home/$USER_NAME" --shell /usr/sbin/nologin "$USER_NAME"
    changed "user $USER_NAME: created"
  fi
  local group
  for group in $(id -nG "$USER_NAME"); do
    if [[ "$group" == sudo || "$group" == admin ]]; then
      gpasswd -d "$USER_NAME" "$group" >/dev/null
      changed "user $USER_NAME: removed from $group"
    fi
  done
  if [[ -e "$R/var/lib/systemd/linger/$USER_NAME" ]]; then
    echo "user $USER_NAME: linger on"
  else
    loginctl enable-linger "$USER_NAME"
    changed "user $USER_NAME: linger enabled"
  fi
  ensure_dir "$DATA" 750 "$USER_NAME:$USER_NAME"
}

# The secrets file: created empty when missing, never overwritten. Dilo fills it in on the VM.
secrets() {
  ensure_dir /etc/diluxone 755 root:root
  if [[ -e "$R$SECRETS" ]]; then
    echo "$SECRETS: exists, left as it is"
  else
    install_text "$(printf '%s\n' \
      "# DiluxOne FM secrets: fill in on the VM, then restart the fm-* services (infra/README.md)." \
      FM_REPO_TOKEN= ANTHROPIC_API_KEY= \
      FM_CF_ACCESS_TEAM_DOMAIN= FM_CF_ACCESS_AUD= FM_SITE_INGEST_URL= FM_PUBLIC_FEED_TOKEN= \
      FM_DATABASE_URL= FM_DATABASE_AUTH= FM_DATABASE_HOST= FM_DATABASE_NAME= FM_DATABASE_USER=)" "$SECRETS" 600 root:root
  fi
  fix_perms "$SECRETS" 600 root:root
}

# deploy.sh's files (#584): the target in deploy-state (its other lines kept), and the pin a hand run sets or releases.
deploy_files() {
  local want=vm
  [[ "$HOME_TARGET" == 0 ]] || want=home
  install_text "$(printf 'target %s\n' "$want"; grep -v '^target ' "$R$DEPLOY_STATE" 2>/dev/null || true)" "$DEPLOY_STATE" 644 root:root
  [[ "$DEPLOY" == 0 ]] || return 0
  if [[ "$REF" != main ]]; then
    install_text "$REF" "$HOLD" 644 root:root
    echo "$HOLD: pinned at $REF, deploy.sh deploys nothing until provision.sh runs with main"
  elif [[ -e "$R$HOLD" ]]; then
    rm -f "$R$HOLD"
    changed "$HOLD: released, deploy.sh deploys main again"
  fi
}

# A key's value in secrets.env, read as data (never sourced), the last line winning, as verify.sh's secret().
secret_value() {
  sed -n "s/^$1=//p" "$R$SECRETS" | tail -n 1 | tr -d '\r'
}

# The GIT_ASKPASS helper: it holds no token and reads FM_REPO_TOKEN from secrets.env only when git asks, so the
# token reaches git only through the helper's stdout. It lives in a fresh root-only directory, removed on exit.
askpass_helper() {
  local dir file
  dir="$(mktemp -d)"
  chmod 700 "$dir"
  # shellcheck disable=SC2064 # the directory is known now, on purpose
  trap "rm -rf '$dir'" EXIT
  # The secrets file's path in single quotes for sh, any quote in it escaped.
  file="'${R//\'/\'\\\'\'}$SECRETS'"
  printf '%s\n' \
    '#!/bin/sh' \
    'case "$1" in' \
    '  Username*) echo x-access-token ;;' \
    "  *) sed -n 's/^FM_REPO_TOKEN=//p' $file | tail -n 1 | tr -d '\\r' ;;" \
    'esac' >"$dir/askpass"
  chmod 700 "$dir/askpass"
  ASKPASS="$dir/askpass"
}

# git on the remote: the token through the helper, no prompt, and no credential store or cache that could keep it.
remote_git() {
  GIT_ASKPASS="$ASKPASS" GIT_TERMINAL_PROMPT=0 git -c credential.helper= "$@" </dev/null
}

# The repo at REF, owned by root and read-only for the services; npm ci only when the commit changed. It stops
# before any git call while FM_REPO_TOKEN is empty: the repository is private.
repo() {
  [[ -n "$(secret_value FM_REPO_TOKEN)" ]] ||
    fail "FM_REPO_TOKEN is empty in $SECRETS: add a fine-grained GitHub token with only \"Contents: read\" on DiluxOne/diluxone-fm (infra/README.md, \"The secrets\"), then run this again"
  askpass_helper
  ensure_dir /opt/diluxone 755 root:root
  if [[ ! -d "$R$APP/.git" ]]; then
    remote_git clone --quiet "$REPO_URL" "$R$APP"
    changed "$APP: cloned"
  fi
  remote_git -C "$R$APP" fetch --quiet origin "$REF"
  WANT="$(git -C "$R$APP" rev-parse FETCH_HEAD)"
  local want="$WANT"
  if [[ "$(git -C "$R$APP" rev-parse HEAD)" != "$want" ]]; then
    git -C "$R$APP" checkout --quiet --force --detach "$want" </dev/null
    changed "$APP: at $REF ($want)"
  fi
  local stamp="$R$APP/node_modules/.fm-commit"
  if [[ "$(cat "$stamp" 2>/dev/null || true)" != "$want" ]]; then
    (cd "$R$APP" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund </dev/null)
    printf '%s\n' "$want" > "$stamp"
    changed "$APP: npm ci at $want"
  fi
}

# Playwright's Chromium (SPEC 4.3: the snap misbehaves under systemd), at the repo's Playwright version, with an
# AppArmor profile that lets its sandbox use user namespaces (Ubuntu 24.04 restricts them).
chromium() {
  ensure_dir "$BROWSERS" 755 root:root
  local version stamp="$R$BROWSERS/.playwright-version"
  version="$(sed -n 's/.*"@playwright\/test": *"\([0-9][0-9.]*\)".*/\1/p' "$R$APP/package.json")"
  [[ -n "$version" ]] || fail "no @playwright/test version in $APP/package.json"
  if [[ "$(cat "$stamp" 2>/dev/null || true)" != "$version" ]]; then
    PLAYWRIGHT_BROWSERS_PATH="$R$BROWSERS" npx --yes "playwright@$version" install --with-deps chromium </dev/null
    printf '%s\n' "$version" > "$stamp"
    changed "chromium: installed with Playwright $version"
  fi
  local found=("$R$BROWSERS"/chromium-*/chrome-linux*/chrome)
  [[ -x "${found[-1]}" ]] || fail "no Chromium under $BROWSERS"
  local target="${found[-1]#"$R"}"
  ensure_dir /opt/diluxone/bin 755 root:root
  if [[ "$(readlink "$R/opt/diluxone/bin/chromium" || true)" != "$target" ]]; then
    ln -sfn "$target" "$R/opt/diluxone/bin/chromium"
    changed "/opt/diluxone/bin/chromium: -> $target"
  fi
  # WSL2's kernel ships without AppArmor, so the home target has no profile to load.
  [[ "$HOME_TARGET" == 1 ]] && return
  install_text "$(printf '%s\n' \
    'abi <abi/4.0>,' \
    'include <tunables/global>' \
    '' \
    "profile diluxone-chromium $BROWSERS/chromium-*/chrome-linux*/chrome flags=(unconfined) {" \
    '  userns,' \
    '  include if exists <local/diluxone-chromium>' \
    '}')" /etc/apparmor.d/diluxone-chromium 644 root:root
  if [[ "$INSTALLED" == 1 ]]; then
    apply_or_undo /etc/apparmor.d/diluxone-chromium apparmor_parser -r "$R/etc/apparmor.d/diluxone-chromium"
    echo "apparmor: diluxone-chromium loaded"
  fi
}

# Who holds X display :$1: nothing (free), "ours" (fm-xvfb@mar-de-ajo's main process, or fm-xvfb's before #599), or "<pid> <comm>" (another process; pid
# and comm are "?" when only the socket is there). A lock file counts only while its pid is alive.
display_holder() {
  local n="$1" pid="" comm
  if [[ -f "$R/tmp/.X$n-lock" ]]; then
    pid="$(tr -dc '0-9' <"$R/tmp/.X$n-lock" | head -c 10)"
    [[ -n "$pid" && -d "$R/proc/$pid" ]] || pid=""
  fi
  if [[ -n "$pid" ]]; then
    if [[ "$pid" == "$(sc show -p MainPID --value "fm-xvfb@$FIRST_STATION" 2>/dev/null || true)" || "$pid" == "$(sc show -p MainPID --value fm-xvfb 2>/dev/null || true)" ]]; then
      echo ours
      return
    fi
    comm="$(tr -dc 'A-Za-z0-9._+-' <"$R/proc/$pid/comm" 2>/dev/null || true)"
    echo "$pid ${comm:-?}"
  elif [[ -e "$R/tmp/.X11-unix/X$n" ]]; then
    echo "? ?"
  fi
}

# "<comm> (pid <pid>)" from display_holder's answer.
holder_name() {
  local pid="${1%% *}" comm="${1#* }"
  echo "$comm (pid $pid)"
}

# The home target's X display for mar-de-ajo when its env file is first written: the one display.env names (the
# display the radio used before the stations) while that one is free or the radio's own, else the first free from :99
# up to :199. Sets DISPLAY_N.
display() {
  local current n holder first
  current="$(sed -n 's/^DISPLAY=:\([0-9][0-9]*\)$/\1/p' "$R$DISPLAY_ENV" 2>/dev/null | tail -n 1 || true)"
  if [[ -n "$current" ]]; then
    holder="$(display_holder "$current")"
    if [[ -z "$holder" || "$holder" == ours ]]; then
      DISPLAY_N="$current"
      return
    fi
  fi
  first="$(display_holder 99)"
  for ((n = 99; n <= 199; n++)); do
    holder="$(display_holder "$n")"
    if [[ -z "$holder" || "$holder" == ours ]]; then
      [[ "$n" == 99 ]] || echo "display: :99 is held by $(holder_name "$first"), the radio uses :$n"
      DISPLAY_N="$n"
      return
    fi
  done
  fail "no free display from :99 to :199, and :99 is held by $(holder_name "$first"): stop it, or free a display, then run this again"
}

# The stations' env files, one path per line, sorted.
station_files() {
  local f
  for f in "$R$STATIONS_DIR"/*.env; do
    [[ -f "$f" && "$f" != *.secrets.env ]] || continue
    printf '%s\n' "$f"
  done | sort
}

# The station ids on this machine.
station_ids() {
  local f id
  while IFS= read -r f; do
    [[ -n "$f" ]] || continue
    id="${f##*/}"
    id="${id%.env}"
    [[ "$id" =~ $STATION_ID ]] && printf '%s\n' "$id"
  done < <(station_files)
}

# One value of a station's env file, read as data, the last line winning.
station_value() {
  sed -n "s/^$2=//p" "$R$STATIONS_DIR/$1.env" 2>/dev/null | tail -n 1 | tr -d '\r'
}

# The stations to provision now (#599): the one --station names, or mar-de-ajo. mar-de-ajo is also written when the
# machine still runs the units from before the stations, so the migration has its env file.
stations() {
  ensure_dir "${STATIONS_DIR%/*}" 755 root:root
  ensure_dir "$STATIONS_DIR" 755 root:root
  if [[ -z "$STATION" ]] || old_units_present; then station "$FIRST_STATION"; fi
  if [[ -n "$STATION" ]]; then station "$STATION"; fi
  # display.env is folded into mar-de-ajo's env file.
  if [[ -e "$R$DISPLAY_ENV" && -e "$R$STATIONS_DIR/$FIRST_STATION.env" ]]; then
    rm -f "$R$DISPLAY_ENV"
    changed "$DISPLAY_ENV: removed, the display is in $STATIONS_DIR/$FIRST_STATION.env"
  fi
}

# One station's env file, secrets file and data folder. An env file that exists is never rewritten, so a station keeps
# its slots; a secrets file that exists is never touched.
station() {
  local id="$1" env="$STATIONS_DIR/$1.env" secrets="$STATIONS_DIR/$1.secrets.env"
  [[ "$id" =~ $STATION_ID ]] || fail "not a station id: ${id:0:40}"
  if [[ -e "$R$env" ]]; then
    echo "$env: exists, left as it is"
  else
    station_env "$id"
    install_text "$ENV_TEXT" "$env" 644 root:root
  fi
  fix_perms "$env" 644 root:root
  if [[ -e "$R$secrets" ]]; then
    echo "$secrets: exists, left as it is"
    [[ "$id" != "$FIRST_STATION" ]] || strip_moved_secrets
  else
    station_secrets "$id"
  fi
  fix_perms "$secrets" 600 root:root
  if [[ "$id" != "$FIRST_STATION" ]]; then
    ensure_dir "$DATA/stations" 750 "$USER_NAME:$USER_NAME"
    ensure_dir "$DATA/stations/$id" 750 "$USER_NAME:$USER_NAME"
  fi
}

# A new station's env file in ENV_TEXT (set here, never in a subshell, so a failure stops the run): its slots, none
# another station holds. No secret ever goes in it.
station_env() {
  local id="$1" display sink pulse base frame url used other n port
  if [[ "$id" == "$FIRST_STATION" ]]; then
    display=99
    if [[ "$HOME_TARGET" == 1 ]]; then
      display
      display="$DISPLAY_N"
    elif [[ -f "$R$DISPLAY_ENV" ]]; then
      display="$(sed -n 's/^DISPLAY=:\([0-9][0-9]*\)$/\1/p' "$R$DISPLAY_ENV" | tail -n 1)"
      display="${display:-99}"
    fi
    sink=fm
    pulse=/run/diluxone-pulse
    base=8080
    frame="$RUN/onair/frame.jpg"
    url=http://127.0.0.1:8080
  else
    # The lowest display from :100 that no station holds (and, at home, nothing else holds).
    used=" "
    for other in $(station_ids); do used+="$(station_value "$other" DISPLAY | tr -dc '0-9') "; done
    for ((n = 100; n <= 199; n++)); do
      [[ "$used" == *" $n "* ]] && continue
      if [[ "$HOME_TARGET" == 1 && -n "$(display_holder "$n")" ]]; then continue; fi
      display="$n"
      break
    done
    [[ -n "${display:-}" ]] || fail "no free display from :100 to :199 for station $id"
    # Ports in steps of 10 above the highest base in use (mar-de-ajo's 8080 is always taken).
    base=8080
    for other in $(station_ids); do
      port="$(station_value "$other" FM_SCENE_PORT | tr -dc '0-9')"
      if [[ -n "$port" ]] && ((10#$port > base)); then base=$((10#$port)); fi
    done
    base=$((base + 10))
    ((base + 3 <= 65535)) || fail "no free ports for station $id"
    sink="fm-$id"
    pulse="/run/diluxone-pulse-$id"
    frame="$RUN/$id/onair/frame.jpg"
    url="http://127.0.0.1:$base/?ws=ws://127.0.0.1:$((base + 1))"
  fi
  ENV_TEXT="$(printf '%s\n' \
    "# DiloFM station $id (#599): written once by infra/provision.sh and never rewritten, so the station keeps its slots." \
    "# No secret here: they are in $id.secrets.env (600)." \
    "FM_STATION_ID=$id" \
    "DISPLAY=:$display" \
    "FM_PULSE_SINK=$sink" \
    "FM_PULSE_DIR=$pulse" \
    "PULSE_SERVER=unix:$pulse/native" \
    "PULSE_SINK=$sink" \
    "FM_ONAIR_DEVICE=$sink.monitor" \
    "FM_SCENE_PORT=$base" \
    "FM_WS_PORT=$((base + 1))" \
    "FM_CONTROL_PORT=$((base + 3))" \
    "FM_SCENE_URL=$url" \
    "FM_RUN_DIR=$RUN" \
    "FM_ONAIR_FRAME=$frame")"
}

# A new station's secrets file, 600: mar-de-ajo's takes its keys out of secrets.env (moved, one write each, never
# printed); any other starts with every key empty, so it never inherits another station's stream key.
station_secrets() {
  local id="$1" file="$STATIONS_DIR/$1.secrets.env" key lines=() pattern
  for key in "${STATION_SECRETS[@]}"; do
    if [[ "$id" == "$FIRST_STATION" ]]; then lines+=("$key=$(secret_value "$key")"); else lines+=("$key="); fi
  done
  install_text "$(printf '%s\n' "# DiloFM station $id's secrets (#599): its stream keys and its channel's credentials. Fill in, then restart its fm-*@$id services." "${lines[@]}")" "$file" 600 root:root
  [[ "$id" == "$FIRST_STATION" ]] || return 0
  strip_moved_secrets
}

# The first station's keys out of secrets.env, each only where its value is the one in the station's secrets file:
# after the migration, and again after a rollback to a commit from before the stations copied them back (deploy.sh).
# A key whose value differs (one Dilo typed there since) stays, and the station's file still wins (read after it).
strip_moved_secrets() {
  local file="$STATIONS_DIR/$FIRST_STATION.secrets.env" key keep=() line drop=0
  [[ -f "$R$file" && -f "$R$SECRETS" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    key="${line%%=*}"
    if [[ "$line" == *=* && " ${STATION_SECRETS[*]} " == *" $key "* ]] && grep -qxF -- "$line" "$R$file"; then
      drop=1
      continue
    fi
    keep+=("$line")
  done <"$R$SECRETS"
  [[ "$drop" == 1 ]] || return 0
  install_text "$(printf '%s\n' "${keep[@]}")" "$SECRETS" 600 root:root
}

# FM_TARGET=home for fm-round@ on the home target, in a drop-in every station's fm-round shares; on the VM no drop-in
# (the default, vm). The drop-in of fm-round.service, from before the stations (#599), is removed.
target() {
  if [[ "$HOME_TARGET" == 1 ]]; then
    install_text $'[Service]\nEnvironment=FM_TARGET=home' "$TARGET_DROP_IN" 644 root:root
  elif [[ -e "$R$TARGET_DROP_IN" ]]; then
    rm -f "$R$TARGET_DROP_IN"
    changed "$TARGET_DROP_IN: removed"
  fi
  if [[ -e "$R$OLD_TARGET_DROP_IN" ]]; then
    rm -f "$R$OLD_TARGET_DROP_IN"
    rmdir "$R${OLD_TARGET_DROP_IN%/*}" 2>/dev/null || true
    changed "$OLD_TARGET_DROP_IN: removed"
  fi
}

# The deployed state: the commit, each installed unit's checksum and each station's env file's, one "<name> <value>"
# line each. It is written only after systemd reloaded and every service runs it, so a run that fails in between leaves
# the old one and the next run reloads and restarts again. A secrets file is never hashed here (the file is readable).
deployed_state() {
  local unit id
  printf 'commit %s\n' "$WANT"
  for unit in "${UNITS[@]}"; do
    printf '%s@.service %s\n' "$unit" "$(sha256sum <"$R/etc/systemd/system/$unit@.service" | cut -d' ' -f1)"
  done
  for unit in "${WATCH_UNITS[@]}" "${DEPLOY_UNITS[@]}"; do
    printf '%s %s\n' "$unit" "$(sha256sum <"$R/etc/systemd/system/$unit" | cut -d' ' -f1)"
  done
  # Only where the target drop-in exists (the home target): the VM's state stays as it was.
  if [[ -f "$R$TARGET_DROP_IN" ]]; then
    printf 'target %s\n' "$(sha256sum <"$R$TARGET_DROP_IN" | cut -d' ' -f1)"
  fi
  for id in $(station_ids); do
    printf 'station:%s %s\n' "$id" "$(sha256sum <"$R$STATIONS_DIR/$id.env" | cut -d' ' -f1)"
  done
}

# The runtime folder (#504): a tmpfiles.d entry recreates it at every boot, and it is made now for this one. The
# watchdog's trigger files the controller wrote on the data volume before are removed. Each station (#599) adds its own
# run folder (its trigger files and stream.json) and its PulseAudio folder, one line each.
rundir() {
  local id lines=() pulse
  for id in $(station_ids); do
    pulse="$(station_value "$id" FM_PULSE_DIR)"
    [[ "$pulse" =~ ^/run/diluxone-pulse(-[a-z0-9-]+)?$ ]] || fail "$STATIONS_DIR/$id.env: FM_PULSE_DIR is not a /run/diluxone-pulse folder"
    lines+=("d $RUN/$id 0750 $USER_NAME $USER_NAME -" "d $pulse 0700 $USER_NAME $USER_NAME -")
  done
  install_text "$(cat "$R$APP/infra/tmpfiles/diluxone.conf"; [[ ${#lines[@]} -eq 0 ]] || printf '%s\n' "${lines[@]}")" "$TMPFILES" 644 root:root
  ensure_dir "$RUN" 750 "$USER_NAME:$USER_NAME"
  for id in $(station_ids); do
    ensure_dir "$RUN/$id" 750 "$USER_NAME:$USER_NAME"
    ensure_dir "$(station_value "$id" FM_PULSE_DIR)" 700 "$USER_NAME:$USER_NAME"
  done
  local step
  for step in browser audio stack; do
    if [[ -e "$R$DATA/$step-restart" ]]; then
      rm -f "$R$DATA/$step-restart"
      changed "$DATA/$step-restart: removed, the trigger is in $RUN now"
    fi
  done
}

# Whether a unit from before the stations (#599) is still installed.
old_units_present() {
  local unit
  for unit in "${OLD_UNITS[@]}"; do
    [[ -e "$R/etc/systemd/system/$unit" ]] && return 0
  done
  return 1
}

# The library's move to the records (#596): npm run library:migrate as diluxone with the services' secrets, one fixed
# command, before the services restart, so the radio starts on library rows and flat <sha256>.mp3 files. Once done it
# changes nothing (and uploads what FM_STORAGE_ACCOUNT's container lacks); a failure of the migration itself fails the
# provision with library.json as it was, and the deploy rolls back. A migration that succeeded has removed library.json
# and the bucket folders: if the new commit then fails its on-air proof, the commit before finds no library and
# composes until the volume's pre-deploy backup (backups/pre-<sha>.tar.gz, infra/README.md) is restored.
library_migrate() {
  systemd-run --uid=diluxone --pipe --wait --collect -p EnvironmentFile="$SECRETS" -E FM_MODE=production -E FM_DATA_DIR="$DATA" /usr/bin/npm --prefix "$APP" run --silent library:migrate </dev/null ||
    fail "npm run library:migrate failed: the library stays as it was; fix what it printed and run this again"
}

# The migration to the stations (#599): every unit from before them is stopped, disabled and removed, and mar-de-ajo's
# instances take over in the same run (units()), with the same display, sink, ports, frame and data. Sets MIGRATED.
migrate_units() {
  local unit found=()
  MIGRATED=0
  for unit in "${OLD_UNITS[@]}"; do
    [[ -e "$R/etc/systemd/system/$unit" ]] && found+=("$unit")
  done
  [[ ${#found[@]} -gt 0 ]] || return 0
  sc stop "${found[@]}" || true
  sc disable --quiet "${found[@]}" || true
  for unit in "${found[@]}"; do
    rm -f "$R/etc/systemd/system/$unit"
    changed "$unit: stopped, disabled and removed, $FIRST_STATION runs its template now"
  done
  MIGRATED=1
}

# The fm-* templates from the repo: copied when they differ, each station's instances enabled and started when they
# are not, and restarted when a template, the station's env file or the code changed since the last deploy
# that went through.
units() {
  local unit now before id inst
  # The old units first: stopping the old fm-audio and fm-stream removes their RuntimeDirectory (/run/diluxone-pulse,
  # /run/diluxone/onair), so the stations' folders are made after it.
  migrate_units
  rundir
  for unit in "${UNITS[@]}"; do
    install_file "$R$APP/infra/systemd/$unit@.service" "/etc/systemd/system/$unit@.service" 644 root:root
  done
  for unit in "${WATCH_UNITS[@]}" "${DEPLOY_UNITS[@]}"; do
    install_file "$R$APP/infra/systemd/$unit" "/etc/systemd/system/$unit" 644 root:root
  done
  now="$(deployed_state)"
  before="$(cat "$R$DEPLOYED" 2>/dev/null || true)"
  local commit_moved=0 reload="$MIGRATED" moved=()
  [[ "$(grep '^commit ' <<<"$before" || true)" == "commit $WANT" ]] || commit_moved=1
  # A new, changed or removed target drop-in reloads systemd and restarts every fm-round@.
  if [[ "$(grep '^target ' <<<"$before" || true)" != "$(grep '^target ' <<<"$now" || true)" ]]; then
    moved+=(fm-round@.service)
    reload=1
  fi
  for unit in "${UNITS[@]/%/@.service}" "${WATCH_UNITS[@]}" "${DEPLOY_UNITS[@]}"; do
    if [[ "$(grep -F "$unit " <<<"$before" | head -n 1 || true)" != "$(grep -F "$unit " <<<"$now" | head -n 1)" ]]; then
      moved+=("$unit")
      reload=1
    fi
  done
  if [[ "$reload" == 1 ]]; then
    sc daemon-reload
    echo "systemd: reloaded"
  fi
  for id in $(station_ids); do
    # A station whose env file changed restarts all its services.
    local station_moved=0
    if [[ "$(grep -F "station:$id " <<<"$before" || true)" != "$(grep -F "station:$id " <<<"$now")" ]]; then station_moved=1; fi
    for unit in "${UNITS[@]}"; do
      inst="$unit@$id"
      if ! sc is-enabled --quiet "$inst" || ! sc is-active --quiet "$inst"; then
        sc enable --now --quiet "$inst"
        changed "$inst: enabled and started"
      elif [[ "$commit_moved" == 1 || "$station_moved" == 1 || " ${moved[*]} " == *" $unit@.service "* ]]; then
        sc restart "$inst"
        changed "$inst: restarted"
      else
        echo "$inst: running"
      fi
    done
    # The watchers: enabled and started once; a changed path unit is restarted. Their services only run when asked.
    for unit in "${WATCH_PATHS[@]}"; do
      inst="$unit@$id.path"
      if ! sc is-enabled --quiet "$inst" || ! sc is-active --quiet "$inst"; then
        sc enable --now --quiet "$inst"
        changed "$inst: enabled and started"
      elif [[ " ${moved[*]} " == *" $unit@.path "* ]]; then
        sc restart "$inst"
        changed "$inst: restarted"
      else
        echo "$inst: watching"
      fi
    done
  done
  # The deploy's timer: enabled and started once, restarted when it changed. Its service only runs when the timer
  # fires: provision.sh never starts a deploy (deploy.sh runs provision.sh).
  if ! sc is-enabled --quiet "$DEPLOY_TIMER" || ! sc is-active --quiet "$DEPLOY_TIMER"; then
    sc enable --now --quiet "$DEPLOY_TIMER"
    changed "$DEPLOY_TIMER: enabled and started"
  elif [[ " ${moved[*]} " == *" $DEPLOY_TIMER "* ]]; then
    sc restart "$DEPLOY_TIMER"
    changed "$DEPLOY_TIMER: restarted"
  else
    echo "$DEPLOY_TIMER: waiting"
  fi
  if [[ "$now" != "$before" ]]; then
    (umask 022 && printf '%s\n' "$now" >"$R$DEPLOYED")
  fi
}

main "$@"
