#!/usr/bin/env bash
# Usage: KIOSK_URL=http://127.0.0.1:8087 [EXPECTED_VERSION=<v>] scripts/postdeploy_check.sh
# Checks: / serves, /api/health ok (and version matches EXPECTED_VERSION if set),
# /api/state has a beans list, and a no-op PATCH of low_at round-trips.
# Prints a PASS/FAIL line per check, then a final PASS or FAIL; exit 0 or 1.
set -euo pipefail

if [ -z "${KIOSK_URL:-}" ]; then
  echo "FAIL: KIOSK_URL is not set"
  exit 1
fi
base="${KIOSK_URL%/}"

body=$(mktemp)
trap 'rm -f "$body"' EXIT

failed=0

report() {
  if [ "$1" = ok ]; then
    echo "PASS: $2"
  else
    echo "FAIL: $2"
    failed=1
  fi
}

# http METHOD PATH [JSON]: sets $code and leaves the response in $body.
http() {
  local method="$1" path="$2" data="${3:-}"
  if [ -n "$data" ]; then
    code=$(curl -sS -m 10 -o "$body" -w '%{http_code}' -X "$method" \
      -H 'Content-Type: application/json' -d "$data" "$base$path" 2>/dev/null) || code=000
  else
    code=$(curl -sS -m 10 -o "$body" -w '%{http_code}' -X "$method" "$base$path" 2>/dev/null) || code=000
  fi
}

# json_get EXPR: evaluates a python expression against the parsed $body as d.
json_get() {
  python3 -c '
import json, sys
try:
    d = json.load(open(sys.argv[1]))
    print(eval(sys.argv[2]))
except Exception:
    print("")
' "$body" "$1"
}

http GET /
if [ "$code" = 200 ]; then report ok "/ returns 200"; else report bad "/ returned HTTP $code"; fi

http GET /api/health
if [ "$code" != 200 ]; then
  report bad "health returned HTTP $code"
else
  status=$(json_get 'd["status"]')
  version=$(json_get 'd["version"]')
  if [ "$status" != ok ]; then
    report bad "health status is '$status'"
  elif [ -n "${EXPECTED_VERSION:-}" ] && [ "$version" != "$EXPECTED_VERSION" ]; then
    report bad "version is '$version', expected '$EXPECTED_VERSION'"
  else
    report ok "health ok, version $version"
  fi
fi

http GET /api/state
if [ "$code" != 200 ]; then
  report bad "state returned HTTP $code"
elif [ "$(json_get 'isinstance(d["beans"], list)')" = True ]; then
  report ok "state has beans list"
else
  report bad "state has no beans list"
fi

http GET /api/settings
low_at=""
if [ "$code" = 200 ]; then
  low_at=$(json_get 'json.dumps(d["low_at"])')
fi
if [ -z "$low_at" ]; then
  report bad "settings unreadable or missing low_at (HTTP $code)"
else
  http PATCH /api/settings "{\"low_at\": $low_at}"
  if [ "$code" != 200 ]; then
    report bad "settings PATCH returned HTTP $code"
  elif [ "$(json_get 'json.dumps(d["low_at"])')" = "$low_at" ]; then
    report ok "settings PATCH round-trips low_at=$low_at"
  else
    report bad "settings PATCH changed low_at"
  fi
fi

if [ "$failed" -eq 0 ]; then
  echo PASS
else
  echo FAIL
  exit 1
fi
