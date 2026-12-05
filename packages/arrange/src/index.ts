import type { Agent, TestAPI } from 'e2e';

/** `act` under another name, typed from `Agent['act']` so the two cannot drift. */
export type Arrange = Agent['act'];

/** The built-in `Agent` plus `arrange`. */
export type ArrangeAgent = Agent & { arrange: Arrange };

/** Adds `arrange` to an agent. It forwards to `agent.act`, looked up at call time. */
export function addArrange(agent: Agent): ArrangeAgent {
  return { ...agent, arrange: (instruction, options) => agent.act(instruction, options) };
}

/**
 * Returns `test` with an `agent` fixture that also has `arrange`. Call it once,
 * in the fixtures file, on the `test` your engine package exports.
 */
export function withArrange<Fixtures extends { readonly agent: Agent }, Worker>(
  test: TestAPI<Fixtures, Worker>,
): TestAPI<Fixtures & { readonly agent: ArrangeAgent }, Worker> {
  // Why: `extend` keeps the type of a fixture named like a built-in, so its
  // result is still typed with the plain `Agent`; only the value gains
  // `arrange`. The input is widened to the concrete `TestAPI` because
  // `extend` cannot check an override against generic fixture types.
  return (test as unknown as TestAPI).extend({
    agent: async ({ agent }, use) => {
      await use(addArrange(agent));
    },
  }) as unknown as TestAPI<Fixtures & { readonly agent: ArrangeAgent }, Worker>;
}
