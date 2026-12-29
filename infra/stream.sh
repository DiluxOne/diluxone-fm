#!/usr/bin/env bash
# fm-stream's command: the ffmpeg of docs/SPEC.md 4.3 (1280x720 at 30 fps, H.264 3000 kbps, keyframe every
# 2 s, AAC 128 kbps, unless Administración set otherwise, below). To YouTube when YT_STREAM_KEY is set (/etc/diluxone/secrets.env); until then it encodes
# the same way and discards the output, so the service and its restarts behave as they will on air.
# The key never reaches the logs: ffmpeg prints no banner, and all it writes goes through a filter that masks it.
# It ends with ffmpeg's exit code, so systemd's Restart=always sees a failure and brings the live back.
# It grabs without the pointer (-draw_mouse 0): what goes on air is the page alone.
# It grabs the display fm-stream@<station> gets in DISPLAY and records its sink's monitor (FM_PULSE_SINK), both from
# /etc/diluxone/stations/<station>.env (#599: :99 and fm for mar-de-ajo, and when unset), never fixed ones. Each input has its own thread queue, sized so a slow stretch of encoding
# never blocks the grab or the sound ("Thread message queue blocking", #347, #370). The queue counts packets: the sound's
# are bytes, so it gets 1024; the grab's are raw 1280x720 frames of 3.7 MB, so it gets 128 (about 470 MB, 4 s), twice
# the old 64 and no more, so a stalled encoder cannot fill the memory or add a lag that never recovers. The audio goes
# through aresample=async=1, which stretches or pads it to keep its timestamps monotonic ("Queue input is backward
# in time", #370), from 0 like the video.
# Monitor's on-air picture (#392): when FM_ONAIR_FRAME is set (/run/diluxone/onair/frame.jpg for mar-de-ajo), a
# second output writes one 640x360 JPEG every 2 s of the same grab it encodes, replaced atomically, for the control
# center to serve. The YouTube output and its settings stay as they are, and no second process grabs the display.
# What it sends comes from Administración > Al aire > Transmisión (#597): the controller writes the validated values to
# FM_RUN_DIR/<station>/stream.json ({ width, height, fps, videoKbps, audioKbps, keyframeSeconds, streamKey }). The file is read
# here as untrusted: each value is checked against the same bounds, only numbers and live|test are taken, and any value
# missing or out of bounds falls back to today's (1280x720, 30 fps, 3000k, 128k, 2 s, the live key), so the video never
# waits on the controller. streamKey picks YT_STREAM_KEY (live) or YT_TEST_STREAM_KEY (test); the key itself never
# leaves this process. --print-command prints the ffmpeg command line with the key masked, and exits.
# FFMPEG and FM_STREAM_URL_BASE are for the tests (tests/stream.test.js) only.
set -euo pipefail

FFMPEG="${FFMPEG:-ffmpeg}"
URL_BASE="${FM_STREAM_URL_BASE:-rtmp://a.rtmp.youtube.com/live2}"
# The station's own (#599): FM_RUN_DIR/<station>/stream.json, mar-de-ajo when FM_STATION_ID is unset. An id that is not
# one (a slash, a dot) reads no file: today's defaults.
STATION="${FM_STATION_ID:-mar-de-ajo}"
CONFIG="${FM_RUN_DIR:-/run/diluxone}/$STATION/stream.json"
[[ "$STATION" =~ ^[a-z0-9][a-z0-9-]{0,31}$ ]] || CONFIG=/nonexistent/stream.json

# One value of stream.json when it is an integer within [min, max], else the default.
value() {
  local key="$1" min="$2" max="$3" fallback="$4" v=""
  if [[ -r "$CONFIG" ]] && command -v jq >/dev/null 2>&1; then
    v="$(jq -r --arg k "$key" 'if type == "object" then (.[$k] // empty) else empty end | if type == "number" then tostring else empty end' "$CONFIG" 2>/dev/null || true)"
  fi
  if [[ "$v" =~ ^[0-9]{1,7}$ ]] && ((10#$v >= min && 10#$v <= max)); then echo "$((10#$v))"; else echo "$fallback"; fi
}
choice() {
  local v=""
  if [[ -r "$CONFIG" ]] && command -v jq >/dev/null 2>&1; then
    v="$(jq -r 'if type == "object" then (.streamKey // empty) else empty end | if type == "string" then . else empty end' "$CONFIG" 2>/dev/null || true)"
  fi
  if [[ "$v" == "test" ]]; then echo test; else echo live; fi
}

width="$(value width 1280 1920 1280)"
height="$(value height 720 1080 720)"
# Two sizes only: 1920x1080 or 1280x720; anything else is today's.
if ! { [[ "$width" == 1920 && "$height" == 1080 ]] || [[ "$width" == 1280 && "$height" == 720 ]]; }; then width=1280 height=720; fi
fps="$(value fps 30 30 30)"
video="$(value videoKbps 1500 6000 3000)"
audio="$(value audioKbps 96 192 128)"
case "$audio" in 96 | 128 | 160 | 192) ;; *) audio=128 ;; esac
keyframe="$(value keyframeSeconds 1 4 2)"
gop=$((fps * keyframe))
# The grab's queue counts raw frames: 128 at 720p (about 470 MB), 64 at 1080p (about 530 MB).
queue=128
if [[ "$width" == 1920 ]]; then queue=64; fi

if [[ "$(choice)" == "test" ]]; then
  KEY="${YT_TEST_STREAM_KEY:-}"
  KEY_NAME=YT_TEST_STREAM_KEY
else
  KEY="${YT_STREAM_KEY:-}"
  KEY_NAME=YT_STREAM_KEY
fi

if [[ -n "$KEY" ]]; then
  output=(-f flv "$URL_BASE/$KEY")
else
  echo "stream.sh: $KEY_NAME is empty, encoding to null until it is set" >&2
  output=(-f null -)
fi

frame=()
if [[ -n "${FM_ONAIR_FRAME:-}" ]]; then
  # Its folder in the machine's runtime folder, which diluxone owns (fm-stream@ removes the frame when it stops).
  (umask 027 && mkdir -p "$(dirname "$FM_ONAIR_FRAME")") 2>/dev/null || true
  frame=(-map 0:v -vf fps=1/2,scale=640:360 -q:v 6 -f image2 -update 1 -atomic_writing 1 "$FM_ONAIR_FRAME")
fi

mask() {
  local line
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ -n "${YT_STREAM_KEY:-}" ]]; then line="${line//"$YT_STREAM_KEY"/<stream key>}"; fi
    if [[ -n "${YT_TEST_STREAM_KEY:-}" ]]; then line="${line//"$YT_TEST_STREAM_KEY"/<stream key>}"; fi
    printf '%s\n' "$line" >&2
  done
}

command=("$FFMPEG" -hide_banner -nostats -loglevel warning
  -thread_queue_size "$queue" -f x11grab -draw_mouse 0 -framerate "$fps" -video_size "${width}x${height}" -i "${DISPLAY:-:99}"
  -thread_queue_size 1024 -f pulse -i "${FM_PULSE_SINK:-fm}.monitor"
  -c:v libx264 -preset veryfast -b:v "${video}k" -maxrate "${video}k" -bufsize "$((video * 2))k"
  -pix_fmt yuv420p -g "$gop"
  -af aresample=async=1:first_pts=0
  -c:a aac -b:a "${audio}k" -ar 44100
  "${output[@]}" ${frame[@]+"${frame[@]}"})

if [[ "${1:-}" == "--print-command" ]]; then
  printf '%s\n' "${command[*]}" | mask 2>&1
  exit 0
fi

exec "${command[@]}" > >(mask) 2>&1
