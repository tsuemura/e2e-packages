import { expect } from 'e2e';
import { test } from './fixtures.ts';

test('arrange meets the precondition', async ({ agent, app, screen }) => {
  await app.open('/');
  await agent.arrange('add one item');
  await expect(screen.getByText('Widget 1')).toBeVisible();
});
