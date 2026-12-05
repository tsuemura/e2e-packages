import type { FinishedRun } from 'e2e';
import { describe, expect, it } from 'vitest';
import { statusReporter } from '../../src/index.ts';

describe('statusReporter', () => {
  it('writes the run status to status.txt', async () => {
    const run = { status: 'failed' } as FinishedRun;

    const files = await statusReporter().reportFiles?.(run, new AbortController().signal);

    expect(files).toEqual([{ path: 'status.txt', content: 'failed\n', label: 'Status' }]);
  });
});
