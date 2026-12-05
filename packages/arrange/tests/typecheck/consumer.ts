import { test as base } from '@e2e-dev/web';
import { withArrange } from '../../src/index.ts';

export const test = withArrange(base);

test('arrange and act both typecheck', async ({ agent }) => {
  await agent.arrange('log in as the demo user');
  await agent.arrange('open the cart', { maxSteps: 5 });
  await agent.act('click Save');
  const result = await agent.arrange('seed data');
  void result;
});

test('a wrong argument to arrange is a type error', async ({ agent }) => {
  // @ts-expect-error instruction must be a string
  await agent.arrange(42);
});
