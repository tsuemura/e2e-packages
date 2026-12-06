import { test as base, type Browser } from '@e2e-dev/web';
import type { ArrangeBrowser } from '../../src/browser.ts';
import { aiDesigner } from '../../src/ai.ts';
import { withArrange } from '../../src/index.ts';

// The real browser fixture fits what arrange uses of it.
export const fits = (browser: Browser): ArrangeBrowser => browser;

export const test = withArrange(base, {
  dir: '.e2e/arrange',
  mode: 'read-only',
  designer: aiDesigner('openai/some-model'),
});

test('arrange and act both typecheck', async ({ agent }) => {
  await agent.arrange('add a draft post');
  await agent.arrange('open the cart', { maxSteps: 5 });
  await agent.act('click Save');
  const result = await agent.arrange('seed data');
  void result;
});

test('a wrong argument to arrange is a type error', async ({ agent }) => {
  // @ts-expect-error instruction must be a string
  await agent.arrange(42);
});
