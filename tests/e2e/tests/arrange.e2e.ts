import { expect, unique } from 'e2e';
import { test } from './fixtures.ts';

// run.sh gives each run its own name, as a timestamp would.
const name = process.env.ARRANGE_E2E_NAME ?? 'Gadget';

test("arrange adds an item and ends on its page", async ({ agent, app, screen }) => {
  await app.open('/');
  await agent.arrange('add an item named {name}', { params: { name: unique(name) } });
  await expect(screen.getByText(name)).toBeVisible();
});
