import { expect, unique } from 'e2e';
import { test } from './fixtures.ts';

// The demo script gives each run its own name. The kiosk keyboard has letters and
// a space only, so the name has no digits.
const name = process.env.KIOSK_PATIENT_NAME ?? 'Pat Example';

test('a checked-in patient gets a ticket for the right department', async ({ agent, app, screen }) => {
  await app.open('/');
  await agent.arrange(
    'check in {name}, born 1990-04-12, main symptom headache for three days, also nausea, no allergies or medication',
    { params: { name: unique(name) } },
  );

  await expect(screen.getByRole('heading', { name: 'Your ticket' })).toBeVisible();
  await expect(screen.getByText(name)).toBeVisible();
  await expect(screen.getByText('Neurology')).toBeVisible();
});
