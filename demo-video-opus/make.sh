#!/usr/bin/env bash
# Builds every version of the demo video from the real site.
#   bash demo-video-opus/make.sh            capture + edit + music
#   SKIP_CAPTURE=1 bash demo-video-opus/make.sh   re-edit the last capture
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p output

[ "${SKIP_CAPTURE:-0}" = 1 ] || node capture.mjs

python3 edit.py 16x9 build/video-16x9.mp4
python3 edit.py 1x1 build/video-1x1.mp4

DUR=$(ffprobe -v error -show_entries format=duration -of csv=p=0 build/video-16x9.mp4)
python3 music.py "$DUR" build/music.wav

for F in 16x9 1x1; do
  # With music: loudness normalised for social playback.
  ffmpeg -hide_banner -loglevel error -y -i "build/video-$F.mp4" -i build/music.wav \
    -map 0:v -map 1:a -c:v copy -af "loudnorm=I=-18:TP=-1.5:LRA=11" -c:a aac -b:a 192k -ar 48000 \
    -shortest -movflags +faststart "output/evolve-racer-demo-$F.mp4"
  # Without music: a silent audio track keeps players and uploaders happy.
  ffmpeg -hide_banner -loglevel error -y -i "build/video-$F.mp4" -f lavfi -i anullsrc=r=48000:cl=stereo \
    -map 0:v -map 1:a -c:v copy -c:a aac -b:a 64k -shortest -movflags +faststart "output/evolve-racer-demo-$F-nomusic.mp4"
done
cp build/music.wav output/music.wav
ls -la output
