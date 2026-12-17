#!/usr/bin/env bash
set -euo pipefail

VERSION="v3.4.19"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

case "$(uname -m)" in
  aarch64|arm64) ASSET="tailwindcss-linux-arm64" ;;
  x86_64|amd64) ASSET="tailwindcss-linux-x64" ;;
  *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

BIN=".tools/tailwindcss-$VERSION-$ASSET"
if [ ! -x "$BIN" ]; then
  mkdir -p .tools
  curl -fsSL -o "$BIN.part" "https://github.com/tailwindlabs/tailwindcss/releases/download/$VERSION/$ASSET"
  chmod +x "$BIN.part"
  mv "$BIN.part" "$BIN"
fi

mkdir -p static/dist
"$BIN" -c tailwind.config.js -i static/src/app.css -o static/dist/app.css --minify
