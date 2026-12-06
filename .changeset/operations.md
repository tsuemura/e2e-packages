---
'e2e-arrange': minor
---

Add the `operations` option: other ways to create test data than a request from the page, such as a seed script or a query, registered by name with a description, an input shape, and a `run` function. The designer sees them next to the UI run's requests and may use one as a plan step, `{ "operation": "<name>", "input": …, "capture": … }`, alone or mixed with requests. A replay calls `run` in the test process with the filled input and captures from the value it resolves with. A plan can only name a registered operation and fill its input.

The check before saving cannot compare an operation with the UI run, so it confirms the name and the input's placeholders and leaves what depends on the operation's captures to the first replay.

`PlanStep` is now `HttpStep | OperationStep`. The report step of a replay is named `replay plan`, formerly `network replay`.
