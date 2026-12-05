# e2e-arrange

Adds `agent.arrange(instruction, options?)` to the tests you write with [e2e](https://www.npmjs.com/package/e2e). It meets a test precondition fast: through the UI once, then straight over HTTP.

`arrange` takes the same arguments as `agent.act` and resolves with an `ActResult`.

## Install

```sh
pnpm add -D e2e-arrange
```

It needs `e2e` `>=0.26.0 <1` and a web target (`@e2e-dev/web`) in your config.

## How it works

`arrange` has two tiers.

1. **Network replay.** When a recording exists for the instruction, `arrange` sends the recorded requests in order with `fetch` from the page, so the browser's own cookies apply. It then opens the page the agent ended on (a reload when the page is already there) and resolves with `modelCalls: 0`. The replay shows in the report as the step `arrange (network replay): <instruction>`.
2. **UI path.** On a miss, or when a replayed status differs from the recorded one or a request throws, `arrange` runs `agent.act`, which has e2e's own UI-action cache. While it runs, `arrange` records the requests the page makes to its own origin whose method is not GET, HEAD, or OPTIONS. Third-party origins are never recorded. If `act` rejects, nothing is saved and the same error is thrown.

A recording is saved when at least one request was recorded. When a stale recording failed to replay and the UI path made no request, it is deleted.

`arrange` calls `agent.act` unchanged when the page has no http(s) origin yet (call `app.open` first), when `mode` is `off`, or when the fixture has no browser.

## Set up

Your `test` comes from your engine package, so this package cannot hand you one. Apply `withArrange` to it once, in your fixtures file, and import `test` from there. The config needs a web target: `withArrange` reads the `browser` fixture, and a config without one fails at collection. For other targets use `addArrange`.

```ts
// tests/fixtures.ts
import { test as base } from '@e2e-dev/web';
import { withArrange } from 'e2e-arrange';

export const test = withArrange(base);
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

## Options

`withArrange(test, options?)`

| Option | Default | Meaning |
| --- | --- | --- |
| `dir` | `.e2e/arrange` | Where recordings live, resolved from the working directory (the project root when you run `e2e run` there). |
| `mode` | `read-only` when `CI` is set, else `read-write` | `read-write` replays and records. `read-only` replays, and never records, writes, or deletes. `off` always runs `agent.act`. |

## What is stored

One pretty-printed file per key, `<dir>/<hash>.json`, written atomically. The key is the SHA-256 of the format version, the page origin when `arrange` is called, the instruction, and `params`. It holds no test identity, so the same precondition in two tests shares one recording. A `params` value that differs on every run (`unique()`) never hits.

Each file holds the instruction, the origin, the end URL, and for every recorded request its method, URL, status, body, and headers.

> **Warning: request bodies are stored as sent.** A login request body holds the password. Keep recordings out of git, for example with `.e2e/` in `.gitignore`, and do not share them.

Headers that carry credentials or that a page cannot set are not stored: `cookie`, `authorization`, `content-length`, `host`, `connection`, `origin`, `referer`, `sec-*`, and any name containing `auth`, `token`, `key`, `secret`, `session`, `csrf`, or `xsrf`. A file with another `version` or an unexpected shape counts as a miss.

## Limits

- A replay fails and falls back to the UI when a later request needs a value from an earlier response (a created id, a CSRF token), because requests are sent as recorded.
- Binary bodies are not supported. Bodies are not redacted.
- Requests sent before the replay failed stay applied. The UI path then runs against that state.
- Mobile targets are not supported.
- Only the page origin at the time of the call is recorded, and a recording is only replayed for that origin.

## API

- `withArrange(test, options?)` returns `test` with an `agent` fixture typed as `Agent & { arrange: Agent['act'] }`.
- `ArrangeOptions` and `ArrangeMode` are the types of `options` and `options.mode`.
- `ArrangeAgent` is the agent type.
- `addArrange(agent)` returns that agent from a plain `Agent`, with `arrange` as a plain alias of `act`. Use it for setups with no web target.
- `Arrange` is the type of the `arrange` method, the same as `Agent['act']`.
- `createArrange({ agent, browser, step, options })` builds one `arrange`. `withArrange` uses it, and it is exported for custom fixtures.
