import { test as base } from '@e2e-dev/web';
import { withArrange } from '../../../src/index.ts';

export const test = withArrange(base);
