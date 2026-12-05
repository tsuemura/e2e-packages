import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { E2EConfig, StepExecutor } from 'e2e';
import { web } from '@e2e-dev/web';

/** Where the stub records each instruction it receives; `run.sh` reads it back. */
export const receivedLog = join(import.meta.dirname, '.e2e', 'tmp', 'received.log');

// Calls no model: it records the instruction and passes the step.
const stub: StepExecutor = {
  name: 'stub',
  version: '1',
  cache: 'off',
  async runStep(ctx) {
    mkdirSync(dirname(receivedLog), { recursive: true });
    appendFileSync(receivedLog, `${ctx.step.kind}: ${ctx.step.instruction}\n`);
    return { status: 'passed', summary: `stub ran ${ctx.step.instruction}` };
  },
};

export default {
  targets: [{ engine: web(), app: { url: 'http://localhost:3000' } }],
  agents: { default: { executor: stub } },
} satisfies E2EConfig;
