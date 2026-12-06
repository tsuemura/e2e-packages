# e2e-arrange

## 0.2.0

### Minor Changes

- ae43351: Replay requests of apps that send a token in a header. `arrange` now watches the requests of the test's browser from the start of each test and keeps, in memory, the latest value of each credential header (`authorization`, and names like `x-csrf-token` or `x-api-key`) the page sent. The designer is told only the names, as `hiddenHeaders`, and a plan step lists the ones it needs in `liveHeaders`. A replay adds their values on the way out of the browser, so a value is never in a plan file, a prompt, or the page's arguments. Formerly such a replay was refused by the API and every run took the UI path.
  
  A design that leaves `authorization` out of a request that carried it, or asks for a header the request did not carry, is not saved. A replay fails, and the UI path runs, when the page has not sent the header yet.
  
  Every request of a test now passes through one more route, which hands it on untouched, unless the mode is `off`.
- 28eee0e: Add the `operations` option: other ways to create test data than a request from the page, such as a seed script or a query, registered by name with a description, an input shape, and a `run` function. The designer sees them next to the UI run's requests and may use one as a plan step, `{ "operation": "<name>", "input": …, "capture": … }`, alone or mixed with requests. A replay calls `run` in the test process with the filled input and captures from the value it resolves with. A plan can only name a registered operation and fill its input.
  
  The check before saving cannot compare an operation with the UI run, so it confirms the name and the input's placeholders and leaves what depends on the operation's captures to the first replay.
  
  `PlanStep` is now `HttpStep | OperationStep`. The report step of a replay is named `replay plan`, formerly `network replay`.

## 0.1.0

### Minor Changes

- a7995d6: Add `withArrange`, which gives the `agent` fixture an `arrange(instruction, options?)` method.

  The first time, `arrange` runs `agent.act` and records the same-origin requests the page made and the page it ended on. A model you pass as `designer` designs a plan from that log: a short sequence of HTTP requests, the page to open, and a goal. Values the server issued, such as an id in the end URL, are captured from a response and reused, and `unique()` params are filled with each run's value. The plan is checked against the run it came from and cached.

  Later runs send the plan from the page, open its page, and check the goal with no model call. When the goal is not reached, `arrange` runs the UI path again and designs a new plan. After two failures since a plan last reached its goal it stops designing, and the file's `lastFailure` says why. Without a `designer`, `arrange` replays the plans it finds and is a plain `agent.act` otherwise.

  `aiDesigner` from `e2e-arrange/ai` makes a designer from an AI SDK model; `ai` is an optional peer dependency. Plans live in `.e2e/arrange` (option `dir`) and are keyed by the page's origin or the `identity` option. `mode` is `read-write`, `read-only` (the default under `CI`), or `off`, and the `E2E_ARRANGE` environment variable overrides it for one run. The designer receives request and response bodies of the run and the end page text. `withArrange` needs a web target; `addArrange` stays the plain alias of `act` for other setups.
