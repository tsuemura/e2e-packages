# e2e-arrange

Adds `agent.arrange(instruction, options?)` to the tests you write with [e2e](https://www.npmjs.com/package/e2e). It prepares the test data a test starts from: through the UI once, then straight over HTTP.

`arrange` takes the same arguments as `agent.act` and resolves with an `ActResult`.

## What it is for

`arrange` is for test data: records the app creates or changes on the server, such as items in a cart, a draft post, or a changed setting. That state lives on the server, so the only way to get it again is to send requests again.

It is not for signing in. A signed-in state lives in the browser, and you get it back by restoring it, not by sending the sign-in request again. Use e2e's [sessions](https://e2e.com/docs/authentication) for that: a setup test signs in once and every test restores the saved session. Sign in that way first, then call `arrange`. Its replayed requests are sent from the page, so they carry the session's cookies. A token the app's own code sends in a header is carried too, see [Tokens in headers](#tokens-in-headers).

## Install

```sh
pnpm add -D e2e-arrange
```

It needs `e2e` `>=0.26.0 <1` and a web target (`@e2e-dev/web`) in your config. To design plans with an [AI SDK](https://ai-sdk.dev) model, also install `ai`; it is an optional peer dependency used only by `e2e-arrange/ai`.

## How it works

1. **The UI run.** The first time, `arrange` runs `agent.act` and records every request the page makes to its own origin, with request and response bodies, and the page the run ended on (URL, title, text).
2. **The design.** A model, the *designer*, reads that log and designs a *plan*: the smallest sequence of HTTP requests (or of [operations](#operations) you registered) that leaves the server in the same state, the page to open afterwards, and a *goal* (the page's path and some texts it must show). Server-issued values, such as the id in `/ticket/1`, are captured from a response and used in later requests and in the page to open. Values you mark with `unique()` are placeholders. The plan is cached.
3. **The check.** Before the plan is saved, it is checked against the run it came from, without a model: each step must match a recorded request with the same method, path, and status, its captures must resolve from the recorded response, and the goal must hold for the page the run ended on. A plan that contradicts its own run is not saved.
4. **The replay.** Later runs send the plan's requests with `fetch` from the page, so the browser's own cookies apply. They open the plan's page and wait a few seconds for the goal. The replay resolves with `modelCalls: 0`.
5. **The redesign.** When a replay does not reach the goal (a different status, a request that throws, a capture that finds nothing, or a goal that never shows), `arrange` goes back to the page it started on, counts the failure in memory, and runs the UI path again, which designs a new plan. Nothing is written until the UI run has succeeded, so if it throws, the old plan stays. A passing new design is saved with the count kept, not reset.

Only a replay that reaches its goal sets `failures` back to 0. A plan is proven by reaching its goal, not by passing the check, so a plan that passes the check but never reaches its goal is given up on too.

A key stops designing after two failures, and `arrange` is then a plain `agent.act`; the file keeps `"plan": null`. Delete the key's file to start over. A designer that throws or answers with something that is not a plan never fails the test: the UI run already did the arranging, so that counts as a failure and the test carries on. `lastFailure` says why.

### In the run output and the report

Each call is one step, `arrange: <instruction>`, with what it did inside: `replay plan`, the `agent.act` of a UI run, and `design plan`. e2e's run output lists agent steps and the steps around them, so a UI run prints as `arrange: … > agent.act "…"`. A replay that reaches its goal prints no line, as any passed `test.step` without an agent step inside; it is in `.e2e/report.json`.

e2e's token and cost totals count the agent only. The designer is your own function, so its call is not in them. A UI run resolves with the result of its `agent.act` as it is, so `modelCalls` there does not count the designer either. The `design plan` step in the report says that a design ran and how long it took.

`arrange` calls `agent.act` unchanged when the page has no http(s) origin yet (call `app.open` first), when `mode` is `off`, or when the fixture has no browser. With no `designer` it still replays the plans it finds and never designs one; a plan then survives one failed replay and is dropped at the second.

## Set up

Your `test` comes from your engine package, so this package cannot hand you one. Apply `withArrange` to it once, in your fixtures file, and import `test` from there. The config needs a web target: `withArrange` reads the `browser` fixture, and a config without one fails at collection. For other targets use `addArrange`.

```ts
// tests/fixtures.ts
import { test as base } from '@e2e-dev/web';
import { gateway } from 'ai';
import { withArrange } from 'e2e-arrange';
import { aiDesigner } from 'e2e-arrange/ai';

export const test = withArrange(base, { designer: aiDesigner(gateway('provider/model')) });
```

```ts
// tests/checkout.e2e.ts
import { test } from './fixtures.ts';

test('checks out a seeded cart', async ({ agent, app }) => {
  await app.open('/');
  await agent.arrange('add two books to the cart');
  await agent.act('click Checkout');
  await agent.assert('the order summary shows two books');
});
```

Acquiring `agent` needs a configured executor or model even when a replay would succeed.

### The designer

A `Designer` is `(prompt: string) => Promise<string>`: a model call, text in and text out. The package writes the prompt and parses the answer (the first `{` to the last `}`), so any model works. `aiDesigner(model)` from `e2e-arrange/ai` wraps `generateText` from the `ai` package. To use another client, write the function yourself; the main entry needs no `ai`.

### Operations

A request from the page is not the only way to create test data. If your project has a seed script, a factory, or a query you trust, register it as an *operation*. The designer then sees it next to the run's requests and may use it as a step, alone or mixed with requests:

```ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { withArrange, type Operations } from 'e2e-arrange';

const run = promisify(execFile);

const operations: Operations = {
  seedProjectWithIssue: {
    description: 'Runs the seed script: creates a project with one open issue. Returns {"projectId": <number>, "issueNumber": <number>}.',
    input: { project: 'the project name', title: 'the issue title' },
    run: async (input) => {
      const { project, title } = input as { project: unknown; title: unknown };
      if (typeof project !== 'string' || typeof title !== 'string') throw new Error('project and title must be strings');
      const { stdout } = await run('npm', ['run', '--silent', 'seed:issue', '--', project, title]);
      return JSON.parse(stdout);
    },
  },
};

export const test = withArrange(base, { designer, operations });
```

A plan step that calls it looks like this, in place of a request:

```json
{ "operation": "seedProjectWithIssue", "input": { "project": "{{param:project}}", "title": "Login button is misaligned" }, "capture": { "projectId": "/projectId", "issueNumber": "/issueNumber" } }
```

- **The designer chooses.** It reads each operation's `description` and `input` as you wrote them, and picks per step between a request and an operation. Say in the description what the operation returns and when to prefer it. The UI run still happens the first time: the goal comes from the page it ends on.
- **You write what runs.** A plan can only name a registered operation and fill its `input`. It cannot carry SQL or a command line of its own. A model wrote the input, so check it in `run`, and pass it to a command as arguments, not through a shell.
- **`run` is called in the test process**, not in the page. The browser's cookies do not apply, so whose data it creates has to come from `input`.
- **The value `run` resolves with can be captured from**, with the same JSON Pointers as a response. A throw fails the replay, and `arrange` falls back to the UI.
- **The check before saving cannot vouch for an operation.** The UI run did not use it. The check confirms that the operation is registered and that its input has a value for every placeholder, and it leaves every request and goal part that needs one of its captures to the first replay. A plan that turns out wrong costs that one failed replay.
- A plan that names an operation you have since removed fails its replay and is redesigned.

### Tokens in headers

Some apps do not rely on cookies: their code adds `Authorization: Bearer …`, or a CSRF token, to each request. A request sent by a replay does not pass through that code, so `arrange` adds the header itself.

- From the start of each test, `arrange` watches the requests of the test's browser and remembers, in memory, the latest value of every credential header the page sent to each origin.
- During the UI run it records only that a request carried such a header. The designer sees its name under `hiddenHeaders`, never its value.
- A plan step names the headers it needs: `"liveHeaders": ["authorization"]`. The plan file holds no value either.
- A replay sends the step with a marker header. A route of the test's browser swaps the marker for the latest value on the way out. The value is not handed to the page and is in no plan, prompt, or report.

Nothing is to set up. Three things follow from how it works:

- **The page must have sent the header before `arrange` is called.** A page that loads its data with the token on open has. If it has not, the replay fails with `needs the header "authorization", which the page has not sent yet`, and the UI path runs.
- **Only a value that stays the same for the session works.** A header made anew for each request, such as an idempotency key or a per-request CSRF token, would repeat an old value.
- **Every request of the test passes through one more route**, which hands it on untouched. A replayed request skips the routes the test registered itself. With `mode: 'off'` nothing is watched.

## Options

`withArrange(test, options?)`

| Option | Default | Meaning |
| --- | --- | --- |
| `designer` | none | The model that designs plans. Without one, `arrange` replays the plans it finds and is a plain `agent.act` otherwise. |
| `operations` | none | Other ways to create test data than a request from the page, by name. See [Operations](#operations). |
| `identity` | the page's origin | What the app is, for the plan's key. Set it when the app is not served on the same origin every run. See [Identity](#identity). |
| `dir` | `.e2e/arrange` | Where plans live, resolved from the working directory (the project root when you run `e2e run` there). |
| `mode` | `read-only` when `CI` is set, else `read-write` | `read-write` replays and designs. `read-only` replays, and never designs, writes, or counts a failure; it has plans to replay only where they were designed or [checked out](#sharing-plans). `off` always runs `agent.act`. |

The mode names and the CI default are the same as e2e's `cache` option, but the two are separate settings. e2e's `cache: 'off'` and `--no-cache` do not reach `arrange`: a package cannot read them. To change the mode for one run, set `E2E_ARRANGE`, which wins over the `mode` option:

```sh
E2E_ARRANGE=off e2e run --no-cache   # every arrange and act goes through the UI
E2E_ARRANGE=read-only e2e run        # replay plans, design nothing, write nothing
```

## What is sent to the designer

The prompt holds:

- the instruction, and the values of your `unique()` params,
- every request the page made to its own origin during the UI run: method, path with query, status, content type, the request headers a page can set that carry no credentials, the request body as sent, and the start of each JSON, HTML, or text response body (cut at 2000 characters),
- the page the run ended on: path, title, and text (cut at a limit).

Sent to a third-party model, this includes anything the app showed or accepted during the run. Request bodies are not redacted: a sign-in done through `arrange` would send its password. Sign in with e2e sessions instead. `Secret` params are part of the key by name and purpose, and their values are never read. Cookies are never put in the log. Of `authorization` and headers named like credentials (`auth`, `token`, `key`, `secret`, `session`, `csrf`, `xsrf`) only the name is, as `hiddenHeaders`; the value never is. Requests to other origins are not recorded.

## What is stored

One pretty-printed file per key, `<dir>/<hash>.json`, written atomically. The key is the SHA-256 of the format version, the app's identity (the `identity` option, else the page origin when `arrange` is called), the instruction, and the params other than `unique()` ones. It holds no test identity, so the same precondition in two tests shares one plan. A `Secret` param is part of the key by its name and purpose.

The file holds `{ version, instruction, origin, plan, failures, lastFailure? }`. `plan` is `null` until a design passed the check, and again once the key gave up. `failures` counts replays and designs that failed since a replay last reached its goal. `lastFailure` is the reason for the latest one, such as `replay: step 1 answered 409, expected 201` or `design: the answer is not valid JSON`, cut at about 300 characters. It is absent when there is none. A file with another `version` or an unexpected shape counts as a miss.

A plan is JSON:

```json
{
  "steps": [
    {
      "method": "POST",
      "url": "/api/receptions",
      "headers": { "content-type": "application/json" },
      "body": { "name": "{{param:name}}", "mainSymptom": "Headache" },
      "expectStatus": 201,
      "capture": { "number": "/number" }
    }
  ],
  "open": "/ticket/{{capture:number}}",
  "goal": { "url": "/ticket/{{capture:number}}", "texts": ["Reception number {{capture:number}}", "{{param:name}}"] }
}
```

`{{param:<name>}}` is a `unique()` param, named by its JSON Pointer in `params` without the leading slash (`name`, `address/city`). `{{capture:<name>}}` is a value an earlier step captured from its JSON response with a JSON Pointer. In a JSON body a filled value needs no escaping. In a URL it is percent-encoded. In a string body it is percent-encoded when the content type is a form and raw otherwise. Every URL must be a path on the page's own origin; the parser rejects anything else.

## Sharing plans

Plans live on your machine. That is enough to try `arrange`: your second run replays what your first run designed.

Committing them is optional, as with e2e's own recordings in `.e2e/cache/`. Add `.e2e/arrange/` to `.gitignore` to keep them local. `e2e init` does not list it, so until you do, your plans show in `git status`.

Commit `.e2e/arrange/` when you want your team or CI to use the plans. With `CI` set the mode is `read-only`: CI replays the plans it checked out and never asks the designer. Without committed plans it has nothing to replay, and every `arrange` there is a plain `agent.act`.

If you commit plans, read each one first. A plan is a list of requests a model wrote, and CI sends them on every run. Check what it holds:

- **Values typed during the UI run are literals in the plan**, unless you marked them with `unique()`. If the run typed a password or a key, the request that carried it is in the log, and the designer can copy it into the plan. This package never reads the value of a `Secret` param, so it cannot take it out. Do not commit such a plan, and prefer not to arrange steps that type secrets.
- **A file with `"plan": null` and `"failures": 2` switches designing off** for that instruction, for everyone who checks it out. Commit it to keep an instruction on the UI path, or delete it to try again.

A replay or a design that fails on your machine rewrites its file, so a committed plan then shows in `git status`. In `read-only` nothing is written.

## Identity

By default a plan is keyed by the page's origin, port included. An app served on a free port (`app.url` with port 0 in the e2e config) or on a per-deploy URL has another origin every run, so its plans are never found.

e2e's own cache keys on `app.identity` from the config, or on the URL as declared, for the same reason. A package cannot read that, so pass a stable name yourself, the same one as `app.identity` if you set it:

```ts
export const test = withArrange(base, { designer, identity: 'shop' });
```

A plan holds paths only, so it runs against whatever origin the page is on. Never share one identity across different apps: a plan designed for one would run against the other.

## Unique params

Mark a value that differs on every run with `unique()` from `e2e`. It does not change the key. The designer sees this run's value and writes `{{param:<name>}}` where it belongs, and each replay fills in the value of its own run.

```ts
import { unique } from 'e2e';

const name = `Ada ${Date.now()}`;
await agent.arrange('register a user named {name}', { params: { name: unique(name) } });
await expect(screen.getByText(name)).toBeVisible();
```

A value that is not wrapped in `unique()` is part of the key, and a plan made with it replays that same value, so a second run can hit a unique constraint. Each such value has its own plan, so a test that runs over ten values pays for ten UI runs and ten designs the first time. That cannot be shared: how a value shows up in a request (`headache` as `Headache`, or as an id) is not something one run reveals.

## Limits

- **A plan is judged only by its goal.** A plan that reaches the goal but missed a side effect, such as a second request the model left out, passes. The check against the UI run catches a plan that contradicts the run, not one that does less than it. Give the goal texts that prove the data exists.
- **A failed replay is not rolled back.** Requests sent before the failure stay applied, and the UI path then runs against that state. It can meet data the replay already created, such as a unique constraint.
- Recording ends once `act` has returned, every request still under way has been answered, and no new one has arrived for 100 ms. A request the page sends later than that is missed. A request that never ends, such as a server-sent event stream, is not recorded.
- Binary bodies are not supported.
- Web only. Mobile targets are not supported.
- Sign-in belongs to e2e sessions, not to `arrange`.
- A credential header is replayed with the value the page last sent, see [Tokens in headers](#tokens-in-headers). One whose value changes with every request, such as a per-request CSRF token, cannot be replayed: the replay fails and the UI path runs.
- Only requests to the page origin at the time of the call are recorded. Without `identity`, a plan is only found again on that same origin.
- The designer's answer is not deterministic. A good plan is cached, so only the first run, and a run after a failure, depends on it.

## API

Main entry:

- `withArrange(test, options?)` returns `test` with an `agent` fixture typed as `Agent & { arrange: Agent['act'] }`.
- `ArrangeOptions` and `ArrangeMode` are the types of `options` and `options.mode`.
- `Designer` is the type of `options.designer`. `Operation` and `Operations` are the types of `options.operations`.
- `Plan` and `PlanStep` are the shape of a stored plan. A `PlanStep` is an `HttpStep` or an `OperationStep`.
- `ArrangeAgent` is the agent type.
- `addArrange(agent)` returns that agent from a plain `Agent`, with `arrange` as a plain alias of `act`. Use it for setups with no web target.
- `Arrange` is the type of the `arrange` method, the same as `Agent['act']`.
- `createArrange({ agent, browser, step, options })` builds one `arrange`. `withArrange` uses it, and it is exported for custom fixtures.

`e2e-arrange/ai`:

- `aiDesigner(model)` returns a `Designer` that asks an AI SDK model.

## Demo

[`examples/reception-kiosk`](https://github.com/tsuemura/e2e-arrange/tree/main/examples/reception-kiosk) is a runnable demo: a check-in that takes about 30 taps through the UI and ends in one request.

## Development

```sh
pnpm install
pnpm check      # lint, typecheck, build, unit tests
pnpm test:e2e   # the real `e2e run` against a stub app
```

Changes to the package come with a changeset (`pnpm changeset`). To release, run `pnpm version-packages`, commit, and run `pnpm release`.
