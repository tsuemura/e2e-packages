import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Designer } from '../../src/index.ts';

const tmp = join(import.meta.dirname, '.e2e', 'tmp');

/** One line per call; `run.sh` counts them. */
export const designerLog = join(tmp, 'designer.log');
/** The last prompt the designer was given; `run.sh` reads it back. */
export const promptFile = join(tmp, 'prompt.txt');

// Calls no model: answers with the file `run.sh` names in ARRANGE_E2E_DESIGN.
export const cannedDesigner: Designer = async (prompt) => {
  mkdirSync(tmp, { recursive: true });
  appendFileSync(designerLog, 'designed\n');
  writeFileSync(promptFile, prompt);
  return readFileSync(join(import.meta.dirname, 'designs', process.env.ARRANGE_E2E_DESIGN ?? 'good.json'), 'utf8');
};
