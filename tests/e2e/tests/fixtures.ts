import { test as base } from '@e2e-dev/web';
import { withArrange } from '../../../src/index.ts';
import { cannedDesigner } from '../designer.ts';

// The mode is explicit, so a CI environment variable cannot turn the first run
// read-only. The identity keeps the key the same when the server's port changes.
export const test = withArrange(base, { mode: 'read-write', designer: cannedDesigner, identity: 'arrange-e2e-items' });
