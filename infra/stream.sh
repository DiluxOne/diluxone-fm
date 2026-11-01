#!/usr/bin/env bash
# fm-stream's command: the ffmpeg of docs/SPEC.md 4.3 (1280x720 at 30 fps, H.264 3000 kbps, keyframe every
# 2 s, AAC 128 kbps). To YouTube when YT_STREAM_KEY is set (/etc/diluxone/secrets.env); until then it encodes
# the same way and discards the output, so the service and its restarts behave as they will on air.
# The key never reaches the logs: ffmpeg prints no banner, and its messages go through a filter that masks it.
set -euo pipefail

if [[ -n "${YT_STREAM_KEY:-}" ]]; then
  output=(-f flv "rtmp://a.rtmp.youtube.com/live2/$YT_STREAM_KEY")
else
  echo "stream.sh: YT_STREAM_KEY is empty, encoding to null until it is set" >&2
  output=(-f null -)
fi

mask() {
  local line
  while IFS= read -r line; do
    if [[ -n "${YT_STREAM_KEY:-}" ]]; then line="${line//"$YT_STREAM_KEY"/<stream key>}"; fi
    printf '%s\n' "$line" >&2
  done
}

exec ffmpeg -hide_banner -nostats -loglevel warning \
  -f x11grab -framerate 30 -video_size 1280x720 -i :99 \
  -f pulse -i fm.monitor \
  -c:v libx264 -preset veryfast -b:v 3000k -maxrate 3000k -bufsize 6000k \
  -pix_fmt yuv420p -g 60 \
  -c:a aac -b:a 128k -ar 44100 \
  "${output[@]}" 2> >(mask)
