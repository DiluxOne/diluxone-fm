#!/usr/bin/env bash
# The first step of `make pre-pr` (#549): the offline render tests load PipeWire's client library through
# node-web-audio-api on Linux, and ci.yml's unit job installs it. This installs the same package where it can without
# a password (root, or `sudo -n`) on Debian or Ubuntu, and otherwise stops before the tests, naming the package and
# the command that installs it. It finds its tools on PATH and reads only FM_OS_RELEASE (default /etc/os-release),
# which picks the file that says whether to try; nothing from the environment reaches the root command.
set -u

PACKAGE="libpipewire-0.3-0t64" # the same as ci.yml's unit job (tests/pre-pr-audio-lib.test.mts checks it)
LIBRARY="libpipewire-0.3.so.0"
OS_RELEASE="${FM_OS_RELEASE:-/etc/os-release}"

# node-web-audio-api loads PipeWire only on Linux: elsewhere nothing is missing.
[ "$(uname -s)" = "Linux" ] || exit 0

has_library() {
  local ldconfig
  ldconfig="$(command -v ldconfig || echo /sbin/ldconfig)"
  "$ldconfig" -p 2>/dev/null | grep -qF "$LIBRARY"
}

stop() {
  {
    echo "make pre-pr: the audio tests need PipeWire's client library ($LIBRARY, package $PACKAGE), and it is missing: $1."
    echo "Install it, then run make pre-pr again:"
    echo "  sudo apt-get install -y --no-install-recommends $PACKAGE"
    echo "(before Ubuntu 24.04 the package is called libpipewire-0.3-0)"
  } >&2
  exit 1
}

has_library && exit 0

# Debian or Ubuntu: ID or ID_LIKE names debian, and apt-get is there.
debian=false
if [ -r "$OS_RELEASE" ] && grep -qE '^(ID|ID_LIKE)=.*\bdebian\b' "$OS_RELEASE" && command -v apt-get >/dev/null 2>&1; then
  debian=true
fi
$debian || stop "this is not a Debian or Ubuntu machine with apt-get, so it is not installed here"

if [ "$(id -u)" = "0" ]; then
  { apt-get update -q && apt-get install -yq --no-install-recommends "$PACKAGE"; } >&2 ||
    stop "apt-get could not install it"
elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  { sudo -n apt-get update -q && sudo -n apt-get install -yq --no-install-recommends "$PACKAGE"; } >&2 ||
    stop "apt-get could not install it"
else
  stop "installing it needs a password, so it is not installed here"
fi

has_library || stop "it is still missing after apt-get installed $PACKAGE"
