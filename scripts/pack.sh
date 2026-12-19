#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(python3 -c "import json; print(json.load(open('$ROOT/manifest.json'))['version'])")"
OUT_DIR="$ROOT/dist"
OUT_ZIP="$OUT_DIR/po0-guard-v${VERSION}.zip"

mkdir -p "$OUT_DIR"
rm -f "$OUT_ZIP"

cd "$ROOT"
zip -r -X "$OUT_ZIP" \
  manifest.json \
  background.js \
  lib \
  popup \
  options \
  icons \
  README.md \
  -x "*.DS_Store" "*/.*"

echo "Packed: $OUT_ZIP ($(du -h "$OUT_ZIP" | awk '{print $1}'))"
