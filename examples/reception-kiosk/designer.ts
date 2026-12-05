import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import type { Designer } from 'e2e-arrange';

/** Asks the Claude Code CLI, which must be installed and signed in. No tools, so it can only answer. */
const claudeCli: Designer = (prompt) =>
  new Promise((resolve, reject) => {
    const child = spawn('claude', ['-p', '--model', 'sonnet', '--tools', ''], { cwd: tmpdir() });
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk));
    child.once('error', reject);
    child.once('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`claude exited with ${code}: ${err}`))));
    child.stdin.end(prompt);
  });

/** The AI Gateway model named by `DEMO_MODEL` when it is set, else the Claude Code CLI. */
export async function demoDesigner(): Promise<Designer> {
  const model = process.env.DEMO_MODEL;
  if (!model) return claudeCli;
  const [{ gateway }, { aiDesigner }] = await Promise.all([import('ai'), import('e2e-arrange/ai')]);
  return aiDesigner(gateway(model));
}
