import { test as base } from '@e2e-dev/web';
import { withArrange } from '../../../src/index.ts';

// Explicit, so a CI environment variable cannot turn the first run read-only.
export const test = withArrange(base, { mode: 'read-write' });
