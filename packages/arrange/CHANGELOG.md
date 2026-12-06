# e2e-arrange

## 0.1.0

### Minor Changes

- a7995d6: Add `withArrange`, which gives the `agent` fixture an `arrange(instruction, options?)` method.

  The first time, `arrange` runs `agent.act` and records the same-origin requests the page made and the page it ended on. A model you pass as `designer` designs a plan from that log: a short sequence of HTTP requests, the page to open, and a goal. Values the server issued, such as an id in the end URL, are captured from a response and reused, and `unique()` params are filled with each run's value. The plan is checked against the run it came from and cached.

  Later runs send the plan from the page, open its page, and check the goal with no model call. When the goal is not reached, `arrange` runs the UI path again and designs a new plan. After two failures since a plan last reached its goal it stops designing, and the file's `lastFailure` says why. Without a `designer`, `arrange` replays the plans it finds and is a plain `agent.act` otherwise.

  `aiDesigner` from `e2e-arrange/ai` makes a designer from an AI SDK model; `ai` is an optional peer dependency. Plans live in `.e2e/arrange` (option `dir`) and are keyed by the page's origin or the `identity` option. `mode` is `read-write`, `read-only` (the default under `CI`), or `off`, and the `E2E_ARRANGE` environment variable overrides it for one run. The designer receives request and response bodies of the run and the end page text. `withArrange` needs a web target; `addArrange` stays the plain alias of `act` for other setups.
