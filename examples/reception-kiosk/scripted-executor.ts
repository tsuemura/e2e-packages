import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ExecutorNode, StepExecutor } from 'e2e';

/** One line per run that used this executor: the number of UI actions it performed. */
export const actionLog = join(import.meta.dirname, '.e2e', 'tmp', 'ui-actions.log');

// Written for this one instruction on purpose: it stands in for a model that would
// read the instruction and work out the taps. The demo needs no key this way.
const instruction = 'check in {name}, born 1990-04-12, main symptom headache for three days, also nausea, no allergies or medication';

function find(node: ExecutorNode, role: string, name: string): ExecutorNode | undefined {
  if (node.role === role && node.name === name) return node;
  for (const child of node.children ?? []) {
    const found = find(child, role, name);
    if (found) return found;
  }
  return undefined;
}

export const scriptedCheckIn: StepExecutor = {
  name: 'scripted-check-in',
  version: '1',
  cache: 'off',
  async runStep(ctx) {
    if (ctx.step.instruction !== instruction) {
      return { status: 'blocked', errorCode: 'AUTOMATION_UNSUPPORTED', summary: 'This executor only knows one check-in.' };
    }
    const name = ctx.step.params?.name;
    if (typeof name !== 'string') return { status: 'failed', summary: 'The step has no name param.' };

    let actions = 0;
    // Looks the control up on the current screen each time: every tap re-renders the page.
    const tap = async (role: string, label: string) => {
      const { tree } = await ctx.observe({ tree: true });
      const node = tree && find(tree, role, label);
      if (!node) throw new Error(`No ${role} named "${label}" on the screen`);
      await ctx.actions.tap({ id: node.id });
      actions += 1;
    };
    const press = async (keys: string) => {
      for (const key of keys) await tap('button', key === ' ' ? 'Space' : key.toLowerCase());
    };
    const choose = (role: 'radio' | 'checkbox', label: string) => tap(role, label);

    await tap('button', 'Check in');
    await press(name);
    await tap('button', 'Next');
    await press('19900412');
    await tap('button', 'Next');
    await choose('radio', 'Headache');
    await tap('button', 'Next');
    await choose('checkbox', 'Nausea');
    await tap('button', 'Next');
    await choose('radio', 'Three days');
    await tap('button', 'Next');
    await choose('checkbox', 'None');
    await tap('button', 'Next');
    await tap('button', 'Confirm');

    // The page ends on the ticket; wait for it so the recording knows the end URL.
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const { tree } = await ctx.observe({ tree: true });
      if (tree && find(tree, 'heading', 'Your ticket')) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    mkdirSync(dirname(actionLog), { recursive: true });
    appendFileSync(actionLog, `${actions}\n`);
    console.log(`scripted-check-in performed ${actions} UI actions`);
    return { status: 'passed', summary: `Checked in ${name} with ${actions} UI actions.` };
  },
};
