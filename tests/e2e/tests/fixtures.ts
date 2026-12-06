import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { test as base } from '@e2e-dev/web';
import { withArrange, type Operations } from '../../../src/index.ts';
import { cannedDesigner } from '../designer.ts';

const run = promisify(execFile);

const operations: Operations = {
  seedItem: {
    description: 'Adds an item with the seed script, without the page. Returns {"id": <number>}.',
    input: { name: 'the item name' },
    run: async (input) => {
      const { name } = input as { name: unknown };
      if (typeof name !== 'string') throw new Error('name must be a string');
      const { stdout } = await run('node', [join(import.meta.dirname, '..', 'seed.ts'), name]);
      return JSON.parse(stdout);
    },
  },
};

// The mode is explicit, so a CI environment variable cannot turn the first run
// read-only. The identity keeps the key the same when the server's port changes.
export const test = withArrange(base, {
  mode: 'read-write',
  designer: cannedDesigner,
  identity: 'arrange-e2e-items',
  operations,
});
