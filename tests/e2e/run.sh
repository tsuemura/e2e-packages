#!/bin/sh
# Runs the real `e2e run` CLI against a stub executor that clicks the page
# (typing the `name` param) and a stub designer that answers with a canned plan
# from designs/. It checks which runs the stub executor and the designer took
# part in, what the server saw, and what the plan file holds.
set -eu
export E2E_TELEMETRY_DISABLED=1
cd "$(dirname "$0")"
e2e=../../node_modules/.bin/e2e

rm -rf .e2e
# The server picks a free port, so every start is another origin.
start_server() {
  rm -f .e2e/tmp/port
  node server.ts &
  server=$!
  until [ -s .e2e/tmp/port ]; do sleep 0.1; done
  port=$(cat .e2e/tmp/port)
  export ARRANGE_E2E_PORT=$port
}
start_server
trap 'kill $server' EXIT

# Starts the next run from a clean server and clean logs; the plan store stays.
reset() {
  curl -fsS -X POST "http://127.0.0.1:$port/__reset${1:-}"
  clear_logs
}
clear_logs() {
  rm -f .e2e/tmp/received.log .e2e/tmp/bodies.log .e2e/tmp/designer.log .e2e/tmp/prompt.txt .e2e/tmp/seeded.log
  : > .e2e/tmp/server.log
}
posts() { grep -c '^POST /api/items$' .e2e/tmp/server.log || true; }
designed() { if [ -f .e2e/tmp/designer.log ]; then wc -l < .e2e/tmp/designer.log | tr -d ' '; else echo 0; fi; }
ui_ran() { [ -f .e2e/tmp/received.log ] && [ "$(cat .e2e/tmp/received.log)" = "act: add an item named {name}" ]; }
plan_file() {
  set -- .e2e/arrange/*.json
  [ "$#" = 1 ] && [ -f "$1" ] || fail "expected exactly one plan file"
  planfile=$1
}
fail() { echo "FAIL: $1" >&2; exit 1; }

echo "== run 1: empty store, the UI path runs and the designer's plan is saved"
reset
ARRANGE_E2E_NAME="Gadget alpha" ARRANGE_E2E_DESIGN=good.json $e2e run arrange.e2e.ts
ui_ran || fail "stub should have run once"
[ "$(posts)" = 1 ] || fail "server should have received one POST"
[ "$(designed)" = 1 ] || fail "designer should have been asked once"
grep -q '/api/items' .e2e/tmp/prompt.txt || fail "the prompt should hold the POST"
grep -q 'Gadget alpha' .e2e/tmp/prompt.txt || fail "the prompt should hold the name"
grep -qF '"responseBody": "{\"id\":1}"' .e2e/tmp/prompt.txt || fail "the prompt should hold the answer with the server-issued id"
grep -q '"url": "/open/1"' .e2e/tmp/prompt.txt || fail "the prompt should hold the page navigation that redirected"
grep -q '"status": 302' .e2e/tmp/prompt.txt || fail "the prompt should hold the redirect"
if grep -q 'sid=secret' .e2e/tmp/prompt.txt; then fail "the prompt holds a cookie"; fi
plan_file
grep -q '"failures": 0' "$planfile" || fail "failures should be 0"
grep -q '{{capture:id}}' "$planfile" || fail "the file should hold the plan"
if grep -q 'alpha' "$planfile"; then fail "the file should not hold name alpha"; fi

echo "== run 2: plan kept, a different name on the same server, replayed with no UI action and no designer"
clear_logs
ARRANGE_E2E_NAME="Gadget beta" ARRANGE_E2E_DESIGN=good.json $e2e run arrange.e2e.ts
[ ! -e .e2e/tmp/received.log ] || fail "stub should not have run"
[ "$(designed)" = 0 ] || fail "designer should not have been asked"
[ "$(posts)" = 1 ] || fail "server should have received one POST from the replay"
[ "$(cat .e2e/tmp/bodies.log)" = '201 {"name":"Gadget beta"}' ] || fail "replay should have sent name beta and got 201, saw: $(cat .e2e/tmp/bodies.log)"

echo "== run 3: the goal fails (the item page says Product now), the UI takes over and the designer redesigns"
reset '?label=Product'
ARRANGE_E2E_NAME="Gadget gamma" ARRANGE_E2E_DESIGN=product.json $e2e run arrange.e2e.ts
ui_ran || fail "stub should have run"
[ "$(posts)" = 2 ] || fail "server should have received the replayed POST and the UI POST"
[ "$(designed)" = 1 ] || fail "designer should have been asked once"
plan_file
grep -q 'Product {{capture:id}}' "$planfile" || fail "the plan should have been replaced"
grep -q '"failures": 1' "$planfile" || fail "a passing design keeps the count, so failures should be 1"
grep -q '"lastFailure": "replay: ' "$planfile" || fail "the file should say why the replay failed"

echo "== run 3b: the new plan reaches its goal, which clears the count and the reason"
reset '?label=Product'
ARRANGE_E2E_NAME="Gadget gamma two" ARRANGE_E2E_DESIGN=product.json $e2e run arrange.e2e.ts
[ ! -e .e2e/tmp/received.log ] || fail "stub should not have run"
[ "$(designed)" = 0 ] || fail "designer should not have been asked"
grep -q '"failures": 0' "$planfile" || fail "failures should be 0 after a replay reached its goal"
if grep -q 'lastFailure' "$planfile"; then fail "lastFailure should be gone"; fi

echo "== run 4: a design that contradicts the run is not saved"
rm -rf .e2e/arrange
reset
ARRANGE_E2E_NAME="Gadget delta" ARRANGE_E2E_DESIGN=inconsistent.json $e2e run arrange.e2e.ts
ui_ran || fail "stub should have run"
[ "$(designed)" = 1 ] || fail "designer should have been asked once"
plan_file
grep -q '"plan": null' "$planfile" || fail "no plan should be saved"
grep -q '"failures": 1' "$planfile" || fail "failures should be 1"
grep -q '"lastFailure": "design: ' "$planfile" || fail "the file should say why the design failed"

echo "== run 5: a second failure gives up"
reset
ARRANGE_E2E_NAME="Gadget epsilon" ARRANGE_E2E_DESIGN=inconsistent.json $e2e run arrange.e2e.ts
[ "$(designed)" = 1 ] || fail "designer should have been asked once more"
grep -q '"failures": 2' "$planfile" || fail "failures should be 2"

echo "== run 6: no more designing for this key; arrange is a plain act"
reset
ARRANGE_E2E_NAME="Gadget zeta" ARRANGE_E2E_DESIGN=good.json $e2e run arrange.e2e.ts
ui_ran || fail "stub should have run"
[ "$(designed)" = 0 ] || fail "designer should not have been asked"
grep -q '"plan": null' "$planfile" || fail "the file should keep no plan"

echo "== run 7: a fresh store, the plan is designed on one port"
rm -rf .e2e/arrange
reset
ARRANGE_E2E_NAME="Gadget eta" ARRANGE_E2E_DESIGN=good.json $e2e run arrange.e2e.ts
plan_file
grep -q '{{capture:id}}' "$planfile" || fail "the file should hold the plan"

echo "== run 8: the server comes back on another port, and the same identity finds the plan"
first_port=$port
kill $server
wait $server 2>/dev/null || true
start_server
[ "$port" != "$first_port" ] || fail "the server should be on another port"
clear_logs
ARRANGE_E2E_NAME="Gadget theta" ARRANGE_E2E_DESIGN=good.json $e2e run arrange.e2e.ts
[ ! -e .e2e/tmp/received.log ] || fail "stub should not have run"
[ "$(designed)" = 0 ] || fail "designer should not have been asked"
[ "$(cat .e2e/tmp/bodies.log)" = '201 {"name":"Gadget theta"}' ] || fail "replay should have sent name theta, saw: $(cat .e2e/tmp/bodies.log)"

echo "== run 9: E2E_ARRANGE=off skips the plan for one run and leaves it in place"
clear_logs
before=$(cat "$planfile")
E2E_ARRANGE=off ARRANGE_E2E_NAME="Gadget iota" ARRANGE_E2E_DESIGN=good.json $e2e run arrange.e2e.ts
ui_ran || fail "stub should have run"
[ "$(designed)" = 0 ] || fail "designer should not have been asked"
[ "$(cat "$planfile")" = "$before" ] || fail "the plan file should be untouched"

echo "== run 10: a fresh store, the designer answers with a plan that calls the registered operation"
rm -rf .e2e/arrange
reset
ARRANGE_E2E_NAME="Gadget kappa" ARRANGE_E2E_DESIGN=operation.json $e2e run arrange.e2e.ts
ui_ran || fail "stub should have run"
grep -q '"name": "seedItem"' .e2e/tmp/prompt.txt || fail "the prompt should list the operation"
[ ! -e .e2e/tmp/seeded.log ] || fail "designing should not run the operation"
plan_file
grep -q '"operation": "seedItem"' "$planfile" || fail "the file should hold the operation step"
grep -q '"failures": 0' "$planfile" || fail "failures should be 0"

echo "== run 11: the plan is replayed by running the seed script, with no UI action and no request from the page"
clear_logs
ARRANGE_E2E_NAME="Gadget lambda" ARRANGE_E2E_DESIGN=operation.json $e2e run arrange.e2e.ts
[ ! -e .e2e/tmp/received.log ] || fail "stub should not have run"
[ "$(designed)" = 0 ] || fail "designer should not have been asked"
[ "$(posts)" = 0 ] || fail "the page should not have posted"
[ "$(cat .e2e/tmp/seeded.log)" = "Gadget lambda" ] || fail "the seed script should have run once with name lambda, saw: $(cat .e2e/tmp/seeded.log)"

echo "== run 12: the API asks for a token; the plan names the header and holds no value"
rm -rf .e2e/arrange
reset '?auth=bearer'
ARRANGE_E2E_NAME="Gadget mu" ARRANGE_E2E_DESIGN=token.json $e2e run arrange.e2e.ts
ui_ran || fail "stub should have run"
[ "$(cat .e2e/tmp/bodies.log)" = '201 {"name":"Gadget mu"}' ] || fail "the page's own POST should have passed with its token, saw: $(cat .e2e/tmp/bodies.log)"
grep -q '"hiddenHeaders"' .e2e/tmp/prompt.txt || fail "the prompt should say the request carried a credential header"
if grep -q 'tok-' .e2e/tmp/prompt.txt; then fail "the prompt holds the token"; fi
plan_file
grep -q '"liveHeaders"' "$planfile" || fail "the file should hold the plan with liveHeaders"
grep -q '"failures": 0' "$planfile" || fail "failures should be 0"
if grep -q 'tok-' "$planfile"; then fail "the plan file holds the token"; fi

echo "== run 13: the replay sends the token the page sent on load, and the API accepts it"
clear_logs
ARRANGE_E2E_NAME="Gadget nu" ARRANGE_E2E_DESIGN=token.json $e2e run arrange.e2e.ts
[ ! -e .e2e/tmp/received.log ] || fail "stub should not have run"
[ "$(designed)" = 0 ] || fail "designer should not have been asked"
[ "$(cat .e2e/tmp/bodies.log)" = '201 {"name":"Gadget nu"}' ] || fail "replay should have been accepted with the token, saw: $(cat .e2e/tmp/bodies.log)"
if grep -rq 'tok-' .e2e/arrange; then fail "the store holds the token"; fi

echo "e2e ok"
