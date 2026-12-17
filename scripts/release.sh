#!/usr/bin/env bash
# Usage: scripts/release.sh [git-ref]   (default HEAD)
# Builds dist/coffee-kiosk-<shorthash>.tar.gz from `git archive` of the ref, so
# uncommitted changes are never shipped. The tarball holds one top-level folder,
# coffee-kiosk-<shorthash>/, with a generated VERSION file (12-char hash).
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
ref="${1:-HEAD}"

version=$(git rev-parse --short=12 "$ref")
name="coffee-kiosk-$version"
paths=(kiosk static deploy scripts pyproject.toml uv.lock .python-version .env.example README.md)

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

include=()
for p in "${paths[@]}"; do
  if git cat-file -e "$ref:$p" 2>/dev/null; then
    include+=("$p")
  else
    echo "warning: $p not in $ref, skipped" >&2
  fi
done

if [ "${#include[@]}" -eq 0 ]; then
  echo "error: nothing to ship in $ref" >&2
  exit 1
fi

mkdir -p "$tmp/$name"
git archive "$ref" "${include[@]}" | tar -x -C "$tmp/$name"
echo "$version" > "$tmp/$name/VERSION"

mkdir -p dist
out="dist/$name.tar.gz"
tar -C "$tmp" -czf "$out" "$name"

echo "tarball: $out"
echo "version: $version"
