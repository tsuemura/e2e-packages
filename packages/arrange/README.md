# e2e-arrange

Adds `agent.arrange(instruction, options?)` to the tests you write with [e2e](https://www.npmjs.com/package/e2e).

`arrange` currently behaves exactly like `agent.act`. It takes the same arguments, runs through the same executor, and resolves with the same result. The report records the step as `agent.act`. The package only makes the name available and typed.

## Install

```sh
pnpm add -D e2e-arrange
```

It needs `e2e` `>=0.26.0 <1`.

## Set up

Your `test` comes from your engine package, so this package cannot hand you one. Apply `withArrange` to it once, in your fixtures file, and import `test` from there.

```ts
// tests/fixtures.ts
import { test as base } from '@e2e-dev/web';
import { withArrange } from 'e2e-arrange';

export const test = withArrange(base);
```

`withArrange` works with the `test` of any engine. It also accepts a `test` you already extended with `base.extend(...)`.

## Use

```ts
// tests/checkout.e2e.ts
import { test } from './fixtures.ts';

test('checks out a seeded cart', async ({ agent }) => {
  await agent.arrange('add two books to the cart');
  await agent.act('click Checkout');
  await agent.assert('the order summary shows two books');
});
```

The other agent methods (`act`, `assert`, `waitFor`, `extract`) are unchanged.

## API

- `withArrange(test)` returns `test` with an `agent` fixture typed as `Agent & { arrange: Agent['act'] }`.
- `ArrangeAgent` is that agent type.
- `addArrange(agent)` returns that agent from a plain `Agent`. Use it when you override the `agent` fixture yourself.
- `Arrange` is the type of the `arrange` method, the same as `Agent['act']`.
