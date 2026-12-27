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

# Everything is in main, so bash has read the whole script before a command can read stdin (bash -s).
main() {
  R="${FM_PROVISION_ROOT:-}"
  R="${R%/}"
  HOME_TARGET=0
  if [[ "${1:-}" == --home ]]; then
    HOME_TARGET=1
    shift
  fi
  # Called by deploy.sh (#584): a full commit only.
  DEPLOY=0
  if [[ "${1:-}" == --deploy ]]; then
    DEPLOY=1
    shift
    [[ "${1:-}" =~ ^[0-9a-f]{40}$ ]] || fail "--deploy takes a full commit"
  fi
  REF="${1:-main}"
  REPO_URL=https://github.com/DiluxOne/diluxone-fm
  APP=/opt/diluxone/fm
  BROWSERS=/opt/diluxone/browsers
  DATA=/var/lib/diluxone
  # The machine's runtime folder (#504): the watchdog's trigger files, never on the data volume.
  RUN=/run/diluxone
  TMPFILES=/etc/tmpfiles.d/diluxone.conf
  SECRETS=/etc/diluxone/secrets.env
  DISPLAY_ENV=/etc/diluxone/display.env
  # The home target's drop-in for fm-round: FM_TARGET=home, so its default infra rates are 0 (#339).
  TARGET_DROP_IN=/etc/systemd/system/fm-round.service.d/target.conf
  USER_NAME=diluxone
  PACKAGES=(xvfb pulseaudio ffmpeg jq git unattended-upgrades)
  UNITS=(fm-xvfb fm-audio fm-scene fm-browser fm-stream fm-round)
  # The music watchdog's restarts (#347), one pair per step of the on-air ladder (#414): a path unit, enabled, and the
  # root oneshot it starts.
  WATCH_PATHS=(fm-browser-restart.path fm-audio-restart.path fm-stack-restart.path)
  WATCH_UNITS=(fm-browser-restart.path fm-browser-restart.service fm-audio-restart.path fm-audio-restart.service fm-stack-restart.path fm-stack-restart.service)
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
  if [[ "$HOME_TARGET" == 1 ]]; then display; fi
  target
  library_migrate
  units
  echo "changed: $CHANGED"
}

fail() {
  echo "provision.sh: $*" >&2
  exit 1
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
    apply_or_undo /etc/systemd/journald.conf.d/diluxone.conf systemctl restart systemd-journald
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
      FM_REPO_TOKEN= ANTHROPIC_API_KEY= YT_STREAM_KEY= YT_CLIENT_ID= YT_CLIENT_SECRET= YT_REFRESH_TOKEN= \
      FM_CF_ACCESS_TEAM_DOMAIN= FM_CF_ACCESS_AUD= FM_SITE_INGEST_URL= FM_PUBLIC_FEED_TOKEN= \
      FM_DATABASE_URL= FM_DATABASE_AUTH= FM_DATABASE_HOST= FM_DATABASE_NAME= FM_DATABASE_USER= FM_STATION_ID=)" "$SECRETS" 600 root:root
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

# Who holds X display :$1: nothing (free), "ours" (fm-xvfb's main process), or "<pid> <comm>" (another process; pid
# and comm are "?" when only the socket is there). A lock file counts only while its pid is alive.
display_holder() {
  local n="$1" pid="" comm
  if [[ -f "$R/tmp/.X$n-lock" ]]; then
    pid="$(tr -dc '0-9' <"$R/tmp/.X$n-lock" | head -c 10)"
    [[ -n "$pid" && -d "$R/proc/$pid" ]] || pid=""
  fi
  if [[ -n "$pid" ]]; then
    if [[ "$pid" == "$(systemctl show -p MainPID --value fm-xvfb 2>/dev/null || true)" ]]; then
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

# The home target's X display, in display.env (read by fm-xvfb, fm-browser and fm-stream, :99 when it is missing):
# the one it names while that one is free or the radio's own, else the first free from :99 up to :199.
display() {
  local current n holder first
  current="$(sed -n 's/^DISPLAY=:\([0-9][0-9]*\)$/\1/p' "$R$DISPLAY_ENV" 2>/dev/null | tail -n 1 || true)"
  if [[ -n "$current" ]]; then
    holder="$(display_holder "$current")"
    if [[ -z "$holder" || "$holder" == ours ]]; then
      write_display "$current"
      return
    fi
  fi
  first="$(display_holder 99)"
  for ((n = 99; n <= 199; n++)); do
    holder="$(display_holder "$n")"
    if [[ -z "$holder" || "$holder" == ours ]]; then
      [[ "$n" == 99 ]] || echo "display: :99 is held by $(holder_name "$first"), the radio uses :$n"
      write_display "$n"
      return
    fi
  done
  fail "no free display from :99 to :199, and :99 is held by $(holder_name "$first"): stop it, or free a display, then run this again"
}

write_display() {
  [[ "$1" =~ ^[0-9]+$ ]] || fail "not a display number: $1"
  install_text "DISPLAY=:$1" "$DISPLAY_ENV" 644 root:root
  echo "display: :$1"
}

# FM_TARGET=home for fm-round on the home target, in a drop-in; on the VM no drop-in (the default, vm).
target() {
  if [[ "$HOME_TARGET" == 1 ]]; then
    install_text $'[Service]\nEnvironment=FM_TARGET=home' "$TARGET_DROP_IN" 644 root:root
  elif [[ -e "$R$TARGET_DROP_IN" ]]; then
    rm -f "$R$TARGET_DROP_IN"
    changed "$TARGET_DROP_IN: removed"
  fi
}

# The deployed state: the commit and each installed unit's checksum, one "<name> <value>" line each. It is written
# only after systemd reloaded and every service runs it, so a run that fails in between leaves the old one and the
# next run reloads and restarts again.
deployed_state() {
  local unit
  printf 'commit %s\n' "$WANT"
  for unit in "${UNITS[@]}"; do
    printf '%s %s\n' "$unit" "$(sha256sum <"$R/etc/systemd/system/$unit.service" | cut -d' ' -f1)"
  done
  for unit in "${WATCH_UNITS[@]}" "${DEPLOY_UNITS[@]}"; do
    printf '%s %s\n' "$unit" "$(sha256sum <"$R/etc/systemd/system/$unit" | cut -d' ' -f1)"
  done
  # Only where display.env exists (the home target): the VM's state stays as it was.
  if [[ -f "$R$DISPLAY_ENV" ]]; then
    printf 'display %s\n' "$(sha256sum <"$R$DISPLAY_ENV" | cut -d' ' -f1)"
  fi
  # Only where the target drop-in exists (the home target), likewise.
  if [[ -f "$R$TARGET_DROP_IN" ]]; then
    printf 'target %s\n' "$(sha256sum <"$R$TARGET_DROP_IN" | cut -d' ' -f1)"
  fi
}

# The runtime folder (#504): a tmpfiles.d entry recreates it at every boot, and it is made now for this one. The
# watchdog's trigger files the controller wrote on the data volume before are removed.
rundir() {
  install_file "$R$APP/infra/tmpfiles/diluxone.conf" "$TMPFILES" 644 root:root
  ensure_dir "$RUN" 750 "$USER_NAME:$USER_NAME"
  local step
  for step in browser audio stack; do
    if [[ -e "$R$DATA/$step-restart" ]]; then
      rm -f "$R$DATA/$step-restart"
      changed "$DATA/$step-restart: removed, the trigger is in $RUN now"
    fi
  done
}

# The fm-* units from the repo: copied when they differ, enabled and started when they are not, and restarted
# when their unit or the code changed since the last deploy that went through.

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
units() {
  local unit now before
  rundir
  for unit in "${UNITS[@]}"; do
    install_file "$R$APP/infra/systemd/$unit.service" "/etc/systemd/system/$unit.service" 644 root:root
  done
  for unit in "${WATCH_UNITS[@]}" "${DEPLOY_UNITS[@]}"; do
    install_file "$R$APP/infra/systemd/$unit" "/etc/systemd/system/$unit" 644 root:root
  done
  now="$(deployed_state)"
  before="$(cat "$R$DEPLOYED" 2>/dev/null || true)"
  local commit_moved=0 reload=0 moved=()
  [[ "$(grep '^commit ' <<<"$before" || true)" == "commit $WANT" ]] || commit_moved=1
  # A new display restarts the three units that use it.
  if [[ "$(grep '^display ' <<<"$before" || true)" != "$(grep '^display ' <<<"$now" || true)" ]]; then
    moved+=(fm-xvfb fm-browser fm-stream)
  fi
  # A new, changed or removed target drop-in reloads systemd and restarts fm-round.
  if [[ "$(grep '^target ' <<<"$before" || true)" != "$(grep '^target ' <<<"$now" || true)" ]]; then
    moved+=(fm-round)
    reload=1
  fi
  for unit in "${UNITS[@]}" "${WATCH_UNITS[@]}" "${DEPLOY_UNITS[@]}"; do
    if [[ "$(grep "^$unit " <<<"$before" || true)" != "$(grep "^$unit " <<<"$now")" ]]; then
      moved+=("$unit")
      reload=1
    fi
  done
  if [[ "$reload" == 1 ]]; then
    systemctl daemon-reload
    echo "systemd: reloaded"
  fi
  for unit in "${UNITS[@]}"; do
    if ! systemctl is-enabled --quiet "$unit" || ! systemctl is-active --quiet "$unit"; then
      systemctl enable --now --quiet "$unit"
      changed "$unit: enabled and started"
    elif [[ "$commit_moved" == 1 || " ${moved[*]} " == *" $unit "* ]]; then
      systemctl restart "$unit"
      changed "$unit: restarted"
    else
      echo "$unit: running"
    fi
  done
  # The watchers: enabled and started once; a changed path unit is restarted. Their services only run when asked.
  for unit in "${WATCH_PATHS[@]}"; do
    if ! systemctl is-enabled --quiet "$unit" || ! systemctl is-active --quiet "$unit"; then
      systemctl enable --now --quiet "$unit"
      changed "$unit: enabled and started"
    elif [[ " ${moved[*]} " == *" $unit "* ]]; then
      systemctl restart "$unit"
      changed "$unit: restarted"
    else
      echo "$unit: watching"
    fi
  done
  # The deploy's timer: enabled and started once, restarted when it changed. Its service only runs when the timer
  # fires: provision.sh never starts a deploy (deploy.sh runs provision.sh).
  if ! systemctl is-enabled --quiet "$DEPLOY_TIMER" || ! systemctl is-active --quiet "$DEPLOY_TIMER"; then
    systemctl enable --now --quiet "$DEPLOY_TIMER"
    changed "$DEPLOY_TIMER: enabled and started"
  elif [[ " ${moved[*]} " == *" $DEPLOY_TIMER "* ]]; then
    systemctl restart "$DEPLOY_TIMER"
    changed "$DEPLOY_TIMER: restarted"
  else
    echo "$DEPLOY_TIMER: waiting"
  fi
  if [[ "$now" != "$before" ]]; then
    (umask 022 && printf '%s\n' "$now" >"$R$DEPLOYED")
  fi
}

main "$@"
