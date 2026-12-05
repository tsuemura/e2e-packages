#!/bin/sh
# Runs the real `e2e run` CLI against a stub executor and checks the stub saw the instruction.
set -eu
export E2E_TELEMETRY_DISABLED=1
cd "$(dirname "$0")"
rm -rf .e2e
../../node_modules/.bin/e2e run
grep -qx 'act: seed one customer' .e2e/tmp/received.log
echo "stub executor received: $(cat .e2e/tmp/received.log)"
