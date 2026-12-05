#!/bin/sh
# Runs the real `e2e run` CLI three times against a stub executor that clicks
# the page, and checks which runs the stub took part in and what the server saw.
set -eu
export E2E_TELEMETRY_DISABLED=1
cd "$(dirname "$0")"
e2e=../../node_modules/.bin/e2e

rm -rf .e2e
node server.ts &
server=$!
trap 'kill $server' EXIT
until [ -s .e2e/tmp/port ]; do sleep 0.1; done
port=$(cat .e2e/tmp/port)
export ARRANGE_E2E_PORT=$port

# Starts the next run from a clean server and clean logs; the recording store stays.
reset() {
  curl -fsS -X POST "http://127.0.0.1:$port/__reset?postStatus=${1:-201}"
  rm -f .e2e/tmp/received.log
  : > .e2e/tmp/server.log
}
posts() { grep -c '^POST /api/items$' .e2e/tmp/server.log || true; }
fail() { echo "FAIL: $1" >&2; exit 1; }

echo "== run 1: empty store, the UI path records"
reset
$e2e run
[ "$(cat .e2e/tmp/received.log)" = "act: add one item" ] || fail "stub should have run once"
[ "$(posts)" = 1 ] || fail "server should have received one POST"
set -- .e2e/arrange/*.json
[ "$#" = 1 ] && [ -f "$1" ] || fail "expected exactly one recording"
grep -q '"content-type"' "$1" || fail "recording lost its content-type header"
if grep -qiE '"(cookie|authorization)"' "$1"; then fail "recording holds a credential header"; fi

echo "== run 2: recording kept, replayed without the stub"
reset
$e2e run
[ ! -e .e2e/tmp/received.log ] || fail "stub should not have run"
[ "$(posts)" = 1 ] || fail "server should have received one POST from the replay"

echo "== run 3: server answers 202 instead of recorded 201, replay fails and the UI path takes over"
reset 202
$e2e run
[ "$(cat .e2e/tmp/received.log)" = "act: add one item" ] || fail "stub should have run again"
[ "$(posts)" = 2 ] || fail "server should have received the replayed POST and the UI POST"
grep -q '"status": 202' "$1" || fail "recording should have been replaced"

echo "e2e ok"
