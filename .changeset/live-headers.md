---
'e2e-arrange': minor
---

Replay requests of apps that send a token in a header. `arrange` now watches the requests of the test's browser from the start of each test and keeps, in memory, the latest value of each credential header (`authorization`, and names like `x-csrf-token` or `x-api-key`) the page sent. The designer is told only the names, as `hiddenHeaders`, and a plan step lists the ones it needs in `liveHeaders`. A replay adds their values on the way out of the browser, so a value is never in a plan file, a prompt, or the page's arguments. Formerly such a replay was refused by the API and every run took the UI path.

A design that leaves `authorization` out of a request that carried it, or asks for a header the request did not carry, is not saved. A replay fails, and the UI path runs, when the page has not sent the header yet.

Every request of a test now passes through one more route, which hands it on untouched, unless the mode is `off`.
