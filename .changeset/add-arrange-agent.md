---
'e2e-arrange': minor
---

Add `withArrange`, which gives the `agent` fixture an `arrange(instruction, options?)` method. The first time, `arrange` runs `agent.act` and records the state-changing HTTP requests the app made to its own origin. Later runs replay those requests from the page and open the page the agent ended on, with no model call. When a replayed status differs from the recorded one, `arrange` falls back to `agent.act`. Recordings live in `.e2e/arrange` (option `dir`), and `mode` is `read-write`, `read-only` (the default under `CI`), or `off`. Params marked with `unique()` do not change the recording key: their recorded values become placeholders in the stored URLs and bodies, and each replay fills in the current run's value. Request bodies are otherwise stored as sent. `withArrange` needs a web target; `addArrange` stays the plain alias of `act` for other setups.
