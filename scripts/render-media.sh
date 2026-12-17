#!/usr/bin/env bash
# Renders the listing and site images in media/ from their sources in media/src/.
# Needs agent-browser (headless Chrome), librsvg and ImageMagick, for example:
#   nix shell nixpkgs#librsvg nixpkgs#imagemagick -c scripts/render-media.sh
# The HTML sources load Inter and JetBrains Mono from Google Fonts, so it needs network access.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/media/src"
out="$root/media"
tmp="$(mktemp -d)"
session="render-media-$$"
port="${RENDER_MEDIA_PORT:-8791}"

python3 -m http.server "$port" --bind 127.0.0.1 --directory "$src" >/dev/null 2>&1 &
server=$!
cleanup() {
  agent-browser --session "$session" close >/dev/null 2>&1 || true
  kill "$server" 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT
sleep 1

# shot <source html> <width> <height> <png out>
shot() {
  agent-browser --session "$session" set viewport "$2" "$3" >/dev/null
  agent-browser --session "$session" open "http://127.0.0.1:$port/$1" >/dev/null
  agent-browser --session "$session" wait --load networkidle >/dev/null
  agent-browser --session "$session" wait 1000 >/dev/null
  agent-browser --session "$session" screenshot "$4" >/dev/null
}

rsvg-convert -w 256 -h 256 "$src/icon.svg" -o "$out/icon.png"
rsvg-convert -w 64 -h 64 "$src/icon.svg" -o "$out/favicon.png"
cp "$src/icon.svg" "$out/icon.svg"

shot cover.html 1600 1000 "$tmp/cover.png"
magick "$tmp/cover.png" -quality 90 "$out/cover.webp"

shot screenshot-dashboard.html 1600 1000 "$tmp/dashboard.png"
magick "$tmp/dashboard.png" -quality 90 "$out/screenshot-dashboard.webp"

shot social.html 1200 630 "$tmp/social.png"
magick "$tmp/social.png" -strip -quality 88 "$out/social.jpg"

ls -l "$out"
