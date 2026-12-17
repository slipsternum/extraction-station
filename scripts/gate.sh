#!/usr/bin/env bash
# Usage: scripts/gate.sh
# Runs lint, API tests and (if present) the e2e run; every step runs even if an
# earlier one fails. Last line is PASS or FAIL; exit 0 or 1.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0

run_step() {
  local name="$1"
  shift
  echo "== $name: $*"
  if "$@"; then
    echo "-- $name: ok"
  else
    echo "-- $name: FAILED"
    failed=1
  fi
}

run_step lint uv run ruff check .
run_step api-tests uv run pytest tests/api -q
if [ -f tests/e2e/run.mjs ]; then
  run_step e2e node tests/e2e/run.mjs
else
  echo "-- e2e: skipped (tests/e2e/run.mjs not found)"
fi

if [ "$failed" -eq 0 ]; then
  echo PASS
else
  echo FAIL
  exit 1
fi
