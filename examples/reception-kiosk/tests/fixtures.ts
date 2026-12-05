import { test as base } from '@e2e-dev/web';
import { withArrange } from 'e2e-arrange';
import { demoDesigner } from '../designer.ts';

// The mode is explicit, so a CI environment variable cannot turn the first run
// read-only. The identity keeps the plan's key the same on whichever port the kiosk starts.
export const test = withArrange(base, {
  mode: 'read-write',
  designer: await demoDesigner(),
  identity: 'reception-kiosk',
});
