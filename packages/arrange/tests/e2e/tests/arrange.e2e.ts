import { expect } from 'e2e';
import { test } from './fixtures.ts';

test('arrange runs through the configured executor', async ({ agent }) => {
  const result = await agent.arrange('seed one customer');
  expect(result.summary).toBe('stub ran seed one customer');
});
