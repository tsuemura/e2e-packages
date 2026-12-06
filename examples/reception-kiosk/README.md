# Reception kiosk

A demo of what `agent.arrange` from [`e2e-arrange`](../../packages/arrange) is good at: test data that takes many UI operations to enter but ends in one HTTP request, on a page whose URL holds a server-issued number.

The app is a hospital reception kiosk, a touch panel with no physical keyboard. A patient checks in by tapping a name on an on-screen keyboard, eight digits on a keypad, and four questionnaire screens with 20, 20, 6, and 12 choices. The last screen sends one `POST /api/receptions`, which answers `201 {"number": n}`. The page then goes to `/ticket/<n>`, which shows the reception number, the patient's name, and a department the server picked from the main symptom.

The test (`tests/check-in.e2e.ts`) needs a checked-in patient and then asserts on the ticket. It gets the patient with one instruction:

```ts
await agent.arrange(
  'check in {name}, born 1990-04-12, main symptom headache for three days, also nausea, no allergies or medication',
  { params: { name: unique(name) } },
);
```

- **First run.** No plan exists, so `arrange` runs `agent.act`. The agent enters everything through the UI. `arrange` records the requests and the ticket page, and a designer model turns them into a plan: send the POST with `{{param:name}}`, capture `/number` from the answer, open `/ticket/{{capture:number}}`, and expect the ticket text.
- **Later runs.** `arrange` sends that POST with the new name, reads the new number from the answer, opens that patient's ticket, and checks the goal. No agent and no model run. The ticket number differs on every run, which a verbatim replay of the first run could not handle.

## Run it

```sh
pnpm install
pnpm --filter e2e-example-reception-kiosk run demo
```

It needs Node 24, a Playwright Chromium, and the [Claude Code CLI](https://code.claude.com), installed and signed in, as the demo's designer. It builds `e2e-arrange`, starts the kiosk on a free port, and runs the test three times (`DEMO_RUNS` changes that) with different random names. It exits non-zero when a check fails. To look at the app yourself, run `pnpm --filter e2e-example-reception-kiosk run start`; it prints its port.

The designer in `designer.ts` runs `claude -p --model sonnet --tools ""` and sends the prompt on stdin. To use an [AI Gateway](https://vercel.com/docs/ai-gateway) model instead, set `DEMO_MODEL` to its id and provide `AI_GATEWAY_API_KEY`: the demo then uses `aiDesigner(gateway(DEMO_MODEL))` from `e2e-arrange/ai`.

## Read the output

Each `ok` line is an assertion. Run 1 checks that the scripted executor ran, that exactly one state-changing request reached the server, that the report has an `agent.act` step and a design step, and that a plan was saved with a `{{param:` placeholder and without the patient's name. Later runs check that the executor did not run, that exactly one more request reached the server and was answered 201, and that the report shows a network replay step and no `agent.act` step.

After the checks the demo prints the plan the designer made, then a summary:

- the number of UI actions the scripted executor performed in run 1,
- the duration of the arrange step in each run, read from `.e2e/report.json`: the `agent.act` step of run 1 and the `network replay` step of later runs, both inside the `arrange: <instruction>` step,
- the duration of the design step, which is the designer model's time.

These durations are one measurement with a scripted executor, not a benchmark. The scripted executor taps far faster than a model-driven agent, which waits for a model response between its actions. The time `arrange` saves with a real agent is therefore larger than the numbers printed here. That is not measured in this demo. The designer's time is paid once per plan.

The designer is a model, so its plan differs from run to run of the demo. The demo fails when it is not saved or does not replay, and says so.

## The scripted executor

`e2e.config.ts` selects `scripted-executor.ts` by default. It uses no model and no key. It is written for this one instruction: it reads `name` from `ctx.step.params` and taps the keys, digits, options, Next, and Confirm. It logs the number of actions it performed. The default budget is 25 actions per step, so the config raises `maxSteps` to 60 for a check-in of about 30 taps.

To drive the UI with a model too, run the demo with `DEMO_AGENT=model` and `AI_GATEWAY_API_KEY`. It selects `gateway(process.env.DEMO_AGENT_MODEL ?? 'openai/gpt-6-luna-fast')` from the `ai` package, as [Models](https://e2e.com/docs/models) describes. The demo script skips the checks about the scripted executor and cannot count UI actions in this mode. This path has not been run: it was written from the e2e docs and nobody has tested it.

## What the designer sees

The prompt holds the instruction, this run's patient name, every same-origin request of the UI run with its request and response body (the POST, the ticket page, the kiosk's own files), and the ticket page's text. Nothing in the demo is secret: the patients are made up.

## Files

- `server.ts` and `public/` are the kiosk. `server.ts` logs each state-changing request to stdout.
- `tests/` holds the fixtures (`withArrange` with the designer) and the test.
- `designer.ts` is the designer: the Claude Code CLI, or an AI Gateway model with `DEMO_MODEL`.
- `scripted-executor.ts` and `e2e.config.ts` are the agents.
- `scripts/demo.ts` is the demo and its check.

The package is `private`, and `.changeset/config.json` sets `privatePackages.version` and `privatePackages.tag` to `false`, so changesets does not version or tag it.
