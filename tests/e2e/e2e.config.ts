import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { E2EConfig, ExecutorNode, StepExecutor } from 'e2e';
import { web } from '@e2e-dev/web';

/** Where the stub records each instruction it receives; `run.sh` reads it back. */
export const receivedLog = join(import.meta.dirname, '.e2e', 'tmp', 'received.log');

function findNode(node: ExecutorNode, role: string, name: string): ExecutorNode | undefined {
  if (node.role === role && node.name === name) return node;
  for (const child of node.children ?? []) {
    const found = findNode(child, role, name);
    if (found) return found;
  }
  return undefined;
}

// Calls no model: it records the instruction, types the `name` param into the
// input when there is one, then really clicks the button, so the page makes its own POST.
const stub: StepExecutor = {
  name: 'stub',
  version: '1',
  cache: 'off',
  async runStep(ctx) {
    mkdirSync(dirname(receivedLog), { recursive: true });
    appendFileSync(receivedLog, `${ctx.step.kind}: ${ctx.step.instruction}\n`);
    const { tree } = await ctx.observe({ tree: true });
    const button = tree && findNode(tree, 'button', 'Add item');
    if (!button) return { status: 'failed', summary: 'stub found no Add item button' };
    const name = ctx.step.params?.name;
    const input = tree && findNode(tree, 'textbox', 'Item name');
    if (typeof name === 'string' && input) await ctx.actions.type({ id: input.id }, name);
    await ctx.actions.tap({ id: button.id });
    return { status: 'passed', summary: `stub ran ${ctx.step.instruction}` };
  },
};

export default {
  targets: [{ engine: web(), app: { url: `http://127.0.0.1:${process.env.ARRANGE_E2E_PORT}` } }],
  agents: { default: { executor: stub } },
} satisfies E2EConfig;
