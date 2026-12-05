import { test as base } from '@e2e-dev/web';
import { withArrange } from 'e2e-arrange';
import { demoDesigner } from '../designer.ts';

// Explicit, so a CI environment variable cannot turn the first run read-only.
export const test = withArrange(base, { mode: 'read-write', designer: await demoDesigner() });
