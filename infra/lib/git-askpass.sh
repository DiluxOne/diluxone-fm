# shellcheck shell=bash
# The GIT_ASKPASS helper infra/deploy.sh sources (#584), the same as provision.sh's own (provision.sh keeps its copy:
# it runs from stdin or from a file git show wrote, with nothing next to it to source). The helper holds no token: it
# reads FM_REPO_TOKEN from secrets.env only when git asks, so the token reaches git only through its stdout, never a
# command line, an environment, a remote URL or .git/config. Needs R (the test root, or empty) and SECRETS.

# Writes the helper into the root-only folder $1 and sets ASKPASS to it.
write_askpass() {
  local dir="$1" file
  # The secrets file's path in single quotes for sh, any quote in it escaped.
  file="'${R//\'/\'\\\'\'}$SECRETS'"
  # shellcheck disable=SC2016 # the helper's own $1, written as it is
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
