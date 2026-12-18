#!/usr/bin/env bash
# fm-stream's command: the ffmpeg of docs/SPEC.md 4.3 (1280x720 at 30 fps, H.264 3000 kbps, keyframe every
# 2 s, AAC 128 kbps). To YouTube when YT_STREAM_KEY is set (/etc/diluxone/secrets.env); until then it encodes
# the same way and discards the output, so the service and its restarts behave as they will on air.
# The key never reaches the logs: ffmpeg prints no banner, and all it writes goes through a filter that masks it.
# It ends with ffmpeg's exit code, so systemd's Restart=always sees a failure and brings the live back.
# It grabs without the pointer (-draw_mouse 0): what goes on air is the page alone.
# It grabs the display fm-stream gets in DISPLAY (:99 unless /etc/diluxone/display.env names another), never a
# fixed one: another X server may hold :99. Each input has its own thread queue, sized so a slow stretch of encoding
# never blocks the grab or the sound ("Thread message queue blocking", #347, #370). The queue counts packets: the sound's
# are bytes, so it gets 1024; the grab's are raw 1280x720 frames of 3.7 MB, so it gets 128 (about 470 MB, 4 s), twice
# the old 64 and no more, so a stalled encoder cannot fill the memory or add a lag that never recovers. The audio goes
# through aresample=async=1, which stretches or pads it to keep its timestamps monotonic ("Queue input is backward
# in time", #370), from 0 like the video.
# Monitor's on-air picture (#392): when FM_ONAIR_FRAME is set (/run/diluxone/onair/frame.jpg, fm-stream.service), a
# second output writes one 640x360 JPEG every 2 s of the same grab it encodes, replaced atomically, for the control
# center to serve. The YouTube output and its settings stay as they are, and no second process grabs the display.
# FFMPEG and FM_STREAM_URL_BASE are for the tests (tests/stream.test.js) only.
set -euo pipefail

FFMPEG="${FFMPEG:-ffmpeg}"
URL_BASE="${FM_STREAM_URL_BASE:-rtmp://a.rtmp.youtube.com/live2}"

if [[ -n "${YT_STREAM_KEY:-}" ]]; then
  output=(-f flv "$URL_BASE/$YT_STREAM_KEY")
else
  echo "stream.sh: YT_STREAM_KEY is empty, encoding to null until it is set" >&2
  output=(-f null -)
fi

frame=()
if [[ -n "${FM_ONAIR_FRAME:-}" ]]; then
  frame=(-map 0:v -vf fps=1/2,scale=640:360 -q:v 6 -f image2 -update 1 -atomic_writing 1 "$FM_ONAIR_FRAME")
fi

mask() {
  local line
  while IFS= read -r line || [[ -n "$line" ]]; do
    if [[ -n "${YT_STREAM_KEY:-}" ]]; then line="${line//"$YT_STREAM_KEY"/<stream key>}"; fi
    printf '%s\n' "$line" >&2
  done
}

exec "$FFMPEG" -hide_banner -nostats -loglevel warning \
  -thread_queue_size 128 -f x11grab -draw_mouse 0 -framerate 30 -video_size 1280x720 -i "${DISPLAY:-:99}" \
  -thread_queue_size 1024 -f pulse -i fm.monitor \
  -c:v libx264 -preset veryfast -b:v 3000k -maxrate 3000k -bufsize 6000k \
  -pix_fmt yuv420p -g 60 \
  -af aresample=async=1:first_pts=0 \
  -c:a aac -b:a 128k -ar 44100 \
  "${output[@]}" ${frame[@]+"${frame[@]}"} > >(mask) 2>&1
