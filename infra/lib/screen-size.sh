#!/usr/bin/env bash
# The display's and the kiosk's size (#597): fm-xvfb and fm-browser run their command through this. It reads
# FM_RUN_DIR/<station>/stream.json (written by the controller from Administración > Al aire > Transmisión) and, only when it says
# 1920x1080, turns the command's 720p sizes into 1080p ones: Xvfb's screen 1280x720x24 into 1920x1080x24 and the
# kiosk's --window-size=1280,722 into 1920,1082 (one row more above and below, as at 720p). Anything else, a missing
# file or one it cannot read leaves the command exactly as written: today's 720p. The file is untrusted: only its two
# numbers are compared, nothing of it reaches the command line.
set -euo pipefail

# The station's own (#599): FM_RUN_DIR/<station>/stream.json, mar-de-ajo when FM_STATION_ID is unset.
STATION="${FM_STATION_ID:-mar-de-ajo}"
CONFIG="${FM_RUN_DIR:-/run/diluxone}/$STATION/stream.json"
[[ "$STATION" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]] || CONFIG=/nonexistent/stream.json
size=""
if [[ -r "$CONFIG" ]] && command -v jq >/dev/null 2>&1; then
  size="$(jq -r 'if type == "object" and (.width | type) == "number" and (.height | type) == "number" then "\(.width)x\(.height)" else empty end' "$CONFIG" 2>/dev/null || true)"
fi

args=("$@")
if [[ "$size" == "1920x1080" ]]; then
  for i in "${!args[@]}"; do
    case "${args[$i]}" in
      1280x720x24) args[$i]=1920x1080x24 ;;
      --window-size=1280,722) args[$i]=--window-size=1920,1082 ;;
    esac
  done
fi
if [[ "${FM_SCREEN_SIZE_PRINT:-}" == 1 ]]; then
  printf '%s\n' "${args[*]}"
  exit 0
fi
exec "${args[@]}"
