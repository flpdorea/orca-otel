#!/usr/bin/env bash
# Assembles the project site into _site/: the pages in site/ and the images
# from media/ that they use. GitHub Pages serves _site/ (.github/workflows/pages.yml).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$root/_site}"

rm -rf "$out"
mkdir -p "$out/media"
cp -R "$root/site/." "$out/"
cp "$root/media/icon.svg" "$root/media/icon.png" "$root/media/favicon.png" "$root/media/social.jpg" "$out/media/"
echo "$out"
