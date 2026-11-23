#!/usr/bin/env bash
# Provisions the DiluxOne FM VM (docs/SPEC.md 4.3 and 8): packages, Node.js 22, Chromium, the diluxone user,
# /etc/diluxone/secrets.env, the repo and the fm-* services. Runs on the VM as root:
#   ssh dilux@<ip> 'sudo bash -s' < infra/provision.sh            (main)
#   ssh dilux@<ip> 'sudo bash -s -- <ref>' < infra/provision.sh   (a branch, tag or commit)
# Or on the home target, WSL2 Ubuntu with systemd (infra/README.md, "Home trial: WSL2 on Windows"):
#   sudo bash infra/provision.sh --home [ref]
# --home only checks first that systemd is PID 1 and skips the AppArmor profile (WSL2's kernel has no AppArmor);
# everything else is the VM's, call for call.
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
  REF="${1:-main}"
  REPO_URL=https://github.com/DiluxOne/diluxone-fm
  APP=/opt/diluxone/fm
  BROWSERS=/opt/diluxone/browsers
  DATA=/var/lib/diluxone
  SECRETS=/etc/diluxone/secrets.env
  USER_NAME=diluxone
  PACKAGES=(xvfb pulseaudio ffmpeg jq git unattended-upgrades)
  UNITS=(fm-xvfb fm-audio fm-scene fm-browser fm-stream fm-round)
  DEPLOYED=/opt/diluxone/.fm-deployed
  CHANGED=0
  WANT=

  [[ -n "$R" || "$EUID" -eq 0 ]] || fail "run it as root (sudo bash -s < infra/provision.sh)"
  [[ "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || fail "not a git ref: $REF"
  if [[ "$HOME_TARGET" == 1 && ! -d "$R/run/systemd/system" ]]; then
    fail "systemd is not running as PID 1: add \"[boot]\" and \"systemd=true\" to /etc/wsl.conf, run \"wsl.exe --shutdown\" in Windows, open Ubuntu again and run this again"
  fi

  journald
  packages
  nodejs
  service_user
  secrets
  repo
  chromium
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

# Node.js 22 from NodeSource: Ubuntu 24.04's nodejs is 18, too old for type stripping.
nodejs() {
  if [[ "$(node -v 2>/dev/null || true)" == v22.* ]]; then
    echo "node: $(node -v)"
    return
  fi
  local setup
  setup="$(mktemp)"
  curl -fsSL https://deb.nodesource.com/setup_22.x -o "$setup"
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
      FM_CF_ACCESS_TEAM_DOMAIN= FM_CF_ACCESS_AUD=)" "$SECRETS" 600 root:root
  fi
  fix_perms "$SECRETS" 600 root:root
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
    (cd "$R$APP" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund </dev/null && npm rebuild better-sqlite3 </dev/null)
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

# The deployed state: the commit and each installed unit's checksum, one "<name> <value>" line each. It is written
# only after systemd reloaded and every service runs it, so a run that fails in between leaves the old one and the
# next run reloads and restarts again.
deployed_state() {
  local unit
  printf 'commit %s\n' "$WANT"
  for unit in "${UNITS[@]}"; do
    printf '%s %s\n' "$unit" "$(sha256sum <"$R/etc/systemd/system/$unit.service" | cut -d' ' -f1)"
  done
}

# The fm-* units from the repo: copied when they differ, enabled and started when they are not, and restarted
# when their unit or the code changed since the last deploy that went through.
units() {
  local unit now before
  for unit in "${UNITS[@]}"; do
    install_file "$R$APP/infra/systemd/$unit.service" "/etc/systemd/system/$unit.service" 644 root:root
  done
  now="$(deployed_state)"
  before="$(cat "$R$DEPLOYED" 2>/dev/null || true)"
  local commit_moved=0 reload=0 moved=()
  [[ "$(grep '^commit ' <<<"$before" || true)" == "commit $WANT" ]] || commit_moved=1
  for unit in "${UNITS[@]}"; do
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
  if [[ "$now" != "$before" ]]; then
    (umask 022 && printf '%s\n' "$now" >"$R$DEPLOYED")
  fi
}

main "$@"
