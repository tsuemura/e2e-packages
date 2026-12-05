// The demo and its check. It starts the kiosk and runs the same test several
// times, each with a different patient name, and asserts what each run did:
//   run 1: no plan yet, so the executor works through the UI and a designer model turns that run into a plan.
//   later runs: the plan exists, so arrange replays it and the executor never runs.
// Step durations come from e2e's own report.json, not from a timer around the CLI.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const arrangeDir = join(root, '.e2e', 'arrange');
const actionLog = join(root, '.e2e', 'tmp', 'ui-actions.log');
const reportFile = join(root, '.e2e', 'report.json');
const modelMode = process.env.DEMO_AGENT === 'model';
const runs = Number(process.env.DEMO_RUNS ?? 3);

interface ReportStep {
  api: string;
  label: string;
  parent?: number;
  durationMs: number;
}
interface ArrangeFile {
  plan: unknown;
  failures: number;
}

const failures: string[] = [];
function check(description: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${description}${ok || detail === '' ? '' : ` (${detail})`}`);
  if (!ok) failures.push(description);
}

// The kiosk keyboard has letters and a space only, so a unique name is made of letters.
function randomWord(length: number) {
  const letters = Array.from({ length }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26)));
  return letters[0]!.toUpperCase() + letters.slice(1).join('');
}
const randomName = () => `${randomWord(3)} ${randomWord(7)}`;

function startServer(): Promise<{ child: ChildProcess; port: number; requests: string[] }> {
  const child = spawn(process.execPath, ['server.ts'], { cwd: root, env: { ...process.env, PORT: '0' } });
  const requests: string[] = [];
  return new Promise((resolve, reject) => {
    let pending = '';
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`the kiosk server exited with ${code} before it listened`)));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const port = /^listening (\d+)$/.exec(line)?.[1];
        if (port) resolve({ child, port: Number(port), requests });
        else requests.push(line);
      }
    });
  });
}

function runTest(port: number, name: string): Promise<number> {
  rmSync(actionLog, { force: true });
  const child = spawn(join(root, 'node_modules', '.bin', 'e2e'), ['run'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, KIOSK_PORT: String(port), KIOSK_PATIENT_NAME: name, E2E_TELEMETRY_DISABLED: '1' },
  });
  return new Promise((resolve) => child.once('exit', (code) => resolve(code ?? 1)));
}

/** The top-level steps of the one test, by what they did. */
function topSteps() {
  const report = JSON.parse(readFileSync(reportFile, 'utf8')) as {
    run: { results: { attempts: { steps: ReportStep[] }[] }[] };
  };
  const steps = (report.run.results[0]?.attempts[0]?.steps ?? []).filter((step) => step.parent === undefined);
  return {
    act: steps.find((step) => step.api === 'agent.act'),
    design: steps.find((step) => step.label.startsWith('arrange (design plan)')),
    replay: steps.find((step) => step.label.startsWith('arrange (network replay)')),
  };
}

const planFiles = () => (existsSync(arrangeDir) ? readdirSync(arrangeDir).filter((file) => file.endsWith('.json')) : []);
const uiActions = () => (existsSync(actionLog) ? readFileSync(actionLog, 'utf8').trim().split('\n').map(Number) : []);

const server = await startServer();
const rows: { name: string; path: string; actionsCount: string; arrangeMs: number | undefined; designMs: number | undefined }[] = [];
let designedPlan: unknown;
try {
  rmSync(arrangeDir, { recursive: true, force: true });
  await fetch(`http://127.0.0.1:${server.port}/__reset`, { method: 'POST' });
  const names = Array.from({ length: runs }, randomName);

  for (const [index, name] of names.entries()) {
    const before = server.requests.length;
    console.log(
      index === 0
        ? `\n== run 1: no plan, patient "${name}" (the designer model is asked once)`
        : `\n== run ${index + 1}: plan kept, server not reset, patient "${name}"`,
    );
    const code = await runTest(server.port, name);
    const { act, design, replay } = topSteps();
    const sent = server.requests.slice(before);
    const n = `run ${index + 1}`;
    check(`${n} passed`, code === 0, `exit ${code}`);

    if (index === 0) {
      const actions = uiActions();
      if (!modelMode) check(`${n}: the scripted executor ran once`, actions.length === 1 && (actions[0] ?? 0) > 0, `log: ${actions}`);
      check(`${n}: one state-changing request reached the server`, sent.length === 1 && sent[0] === 'POST /api/receptions 201', sent.join(', '));
      check(`${n}: the report has an agent.act step and a design step`, act !== undefined && design !== undefined);
      const [file] = planFiles();
      const text = file ? readFileSync(join(arrangeDir, file), 'utf8') : '';
      const saved = text ? (JSON.parse(text) as ArrangeFile) : undefined;
      check(`${n}: a plan was saved`, saved?.plan != null, saved ? `failures: ${saved.failures}` : 'no file');
      check(`${n}: the plan holds a {{param: placeholder and not the name`, text.includes('{{param:') && !text.includes(name));
      designedPlan = saved?.plan;
      rows.push({ name, path: 'UI run + design', actionsCount: modelMode ? 'n/a' : String(actions[0] ?? 'n/a'), arrangeMs: act?.durationMs, designMs: design?.durationMs });
    } else {
      check(`${n}: the scripted executor did not run`, uiActions().length === 0);
      check(`${n}: one more state-changing request reached the server, answered 201`, sent.length === 1 && sent[0] === 'POST /api/receptions 201', sent.join(', '));
      check(`${n}: the report has a network replay step and no agent.act step`, replay !== undefined && act === undefined, replay?.label);
      rows.push({ name, path: 'replay', actionsCount: '0', arrangeMs: replay?.durationMs, designMs: undefined });
    }
  }

  console.log('\n== the designed plan');
  console.log(JSON.stringify(designedPlan, null, 2));
  console.log('\n== summary (one measurement, scripted executor)');
  for (const [index, row] of rows.entries()) {
    const design = row.designMs === undefined ? '' : `, design ${row.designMs} ms`;
    console.log(`   run ${index + 1}  ${row.path.padEnd(15)} "${row.name}"  UI actions ${row.actionsCount.padStart(3)}  arrange ${row.arrangeMs ?? 'n/a'} ms${design}`);
  }
  console.log('   A scripted executor taps much faster than a model-driven agent, so a real agent saves more than this.');
} finally {
  server.child.kill();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\ndemo ok');
