#!/usr/bin/env bash
# Usage: KIOSK_URL=http://127.0.0.1:8087 scripts/predeploy_check.sh
# PASS when GET $KIOSK_URL/api/health answers 200 with status ok and busy false.
# Last line is PASS or FAIL; exit 0 or 1.
# On a first deploy (service not installed yet) the URL is unreachable and this
# prints "FAIL: unreachable"; the deployer decides whether that is acceptable.
set -euo pipefail

fail() {
  echo "FAIL: $1"
  exit 1
}

if [ -z "${KIOSK_URL:-}" ]; then
  fail "KIOSK_URL is not set"
fi
base="${KIOSK_URL%/}"

body=$(mktemp)
trap 'rm -f "$body"' EXIT

code=$(curl -sS -m 10 -o "$body" -w '%{http_code}' "$base/api/health" 2>/dev/null) || code=000
if [ "$code" = "000" ]; then
  fail "unreachable ($base/api/health)"
fi
if [ "$code" != "200" ]; then
  fail "health returned HTTP $code"
fi

verdict=$(python3 -c '
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception:
    print("bad JSON from health")
    sys.exit(0)
if d.get("status") != "ok":
    print("status is " + repr(d.get("status")))
elif d.get("busy"):
    print("busy: " + str(d.get("busy_reason")))
else:
    print("ok version=" + str(d.get("version")))
' "$body")

case "$verdict" in
  ok*)
    echo "health: $verdict"
    echo PASS
    ;;
  *) fail "$verdict" ;;
esac
