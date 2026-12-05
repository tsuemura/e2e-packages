# Reception kiosk

A demo of what `agent.arrange` from [`e2e-arrange`](../../packages/arrange) is good at: test data that takes many UI operations to enter but ends in one HTTP request.

The app is a hospital reception kiosk, a touch panel with no physical keyboard. A patient checks in by tapping a name on an on-screen keyboard, eight digits on a keypad, and four questionnaire screens with 20, 20, 6, and 12 choices. The last screen sends one `POST /api/receptions`. The ticket screen then shows the reception number, the patient's name, and a department the server picked from the main symptom.

The test (`tests/check-in.e2e.ts`) needs a checked-in patient and then asserts on the ticket. It gets the patient with one instruction:

```ts
await agent.arrange(
  'check in {name}, born 1990-04-12, main symptom headache for three days, also nausea, no allergies or medication',
  { params: { name: unique(name) } },
);
```

- **First run.** No recording exists, so `arrange` runs `agent.act`. The agent enters everything through the UI, and `arrange` records the one state-changing request it sent. The name in that request becomes a `{{param:/name}}` placeholder.
- **Second run.** A recording exists, so `arrange` sends that request with the new name and opens the ticket page. No agent runs.

## Run it

```sh
pnpm install
pnpm --filter e2e-example-reception-kiosk run demo
```

It needs Node 24 and a Playwright Chromium, as the `e2e-arrange` e2e test does. It builds `e2e-arrange`, starts the kiosk on a free port, and runs the test twice with two different random names. It exits non-zero when a check fails. To look at the app yourself, run `pnpm --filter e2e-example-reception-kiosk run start`; it prints its port.

## Read the output

Each `ok` line is an assertion. Run 1 checks that the scripted executor ran, that exactly one state-changing request reached the server, and that the recording holds a `{{param:/name` placeholder and not the name. Run 2 checks that the executor did not run, that exactly one more request reached the server and was answered 201, and that the report shows a network replay step.

The summary prints:

- the number of UI actions the scripted executor performed in run 1,
- the requests run 2 replayed, out of the requests recorded,
- the duration of the `arrange` step in each run, read from `.e2e/report.json`. That is the `agent.act` step of run 1 and the `arrange (network replay)` step of run 2.

These durations are one measurement with a scripted executor, not a benchmark. In run 1 most of the time is the executor looking at the screen before each tap, not the taps: the trace shows about 25 ms per tap (inferred from one trace, not isolated).

The scripted executor taps far faster than a model-driven agent, which waits for a model response between its actions. The time `arrange` saves with a real agent is therefore larger than the numbers printed here. That is not measured in this demo.

## The scripted executor

`e2e.config.ts` selects `scripted-executor.ts` by default. It uses no model and no key. It is written for this one instruction: it reads `name` from `ctx.step.params` and taps the keys, digits, options, Next, and Confirm. It logs the number of actions it performed. The default budget is 25 actions per step, so the config raises `maxSteps` to 60 for a check-in of about 30 taps.

## Use a real model

```sh
DEMO_AGENT=model AI_GATEWAY_API_KEY=... pnpm --filter e2e-example-reception-kiosk run demo
```

This selects `gateway(process.env.DEMO_MODEL ?? 'openai/gpt-6-luna-fast')` from the `ai` package, as [Models](https://e2e.com/docs/models) describes. Set `DEMO_MODEL` to another gateway model id, or edit `e2e.config.ts` to use another provider. The demo script skips the checks about the scripted executor and cannot count UI actions in this mode. This path has not been run: it was written from the e2e docs and nobody has tested it.

## Why the ticket is at `/ticket`

A recording replays the URL the agent ended on, as recorded. With a ticket at `/ticket/<number>`, the second run would open `/ticket/1`, which is the first run's patient. Values taken from a response are not filled in, as the `e2e-arrange` README states. So the server sets a `reception` cookie on the 201 response and serves the ticket at `/ticket` for that cookie. The replayed request is sent from the page, so the browser stores the cookie.

## Files

- `server.ts` and `public/` are the kiosk. `server.ts` logs each state-changing request to stdout.
- `tests/` holds the fixtures (`withArrange`) and the test.
- `scripted-executor.ts` and `e2e.config.ts` are the agents.
- `scripts/demo.ts` is the demo and its check.

The package is `private`, and `.changeset/config.json` sets `privatePackages.version` and `privatePackages.tag` to `false`, so changesets does not version or tag it.
