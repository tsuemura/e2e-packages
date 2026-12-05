// The demo and its check. It starts the kiosk, runs the same test twice with two
// different patient names, and asserts what each run did:
//   run 1: no recording, so the executor works through the UI and arrange records the one POST.
//   run 2: the recording exists, so arrange replays that POST and the executor never runs.
// Step durations come from e2e's own report.json, not from a timer around the CLI.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const arrangeDir = join(root, '.e2e', 'arrange');
const actionLog = join(root, '.e2e', 'tmp', 'ui-actions.log');
const reportFile = join(root, '.e2e', 'report.json');
const modelMode = process.env.DEMO_AGENT === 'model';

interface ReportStep {
  api: string;
  label: string;
  parent?: number;
  durationMs: number;
}
interface Recording {
  requests: { method: string; url: string; status: number; body?: string }[];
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

/** The step that did the arrange work: the agent.act of the UI path, or the network replay step. */
function arrangeStep() {
  const report = JSON.parse(readFileSync(reportFile, 'utf8')) as {
    run: { results: { attempts: { steps: ReportStep[] }[] }[] };
  };
  const steps = report.run.results[0]?.attempts[0]?.steps ?? [];
  return steps.find((step) => step.parent === undefined && (step.api === 'agent.act' || step.label.startsWith('arrange (network replay)')));
}

const recordings = () => (existsSync(arrangeDir) ? readdirSync(arrangeDir).filter((file) => file.endsWith('.json')) : []);
const uiActions = () => (existsSync(actionLog) ? readFileSync(actionLog, 'utf8').trim().split('\n').map(Number) : []);

const server = await startServer();
try {
  rmSync(arrangeDir, { recursive: true, force: true });
  await fetch(`http://127.0.0.1:${server.port}/__reset`, { method: 'POST' });
  const [firstName, secondName] = [randomName(), randomName()];

  console.log(`\n== run 1: no recording, patient "${firstName}"`);
  const code1 = await runTest(server.port, firstName);
  const actions = uiActions();
  const step1 = arrangeStep();
  check('run 1 passed', code1 === 0, `exit ${code1}`);
  if (!modelMode) check('run 1: the scripted executor ran once', actions.length === 1 && (actions[0] ?? 0) > 0, `log: ${actions}`);
  check('run 1: one state-changing request reached the server', server.requests.length === 1 && server.requests[0] === 'POST /api/receptions 201', server.requests.join(', '));
  const [file] = recordings();
  const recordingText = file ? readFileSync(join(arrangeDir, file), 'utf8') : '';
  check('run 1: one recording exists', recordings().length === 1);
  check('run 1: the recording holds a {{param:/name placeholder', recordingText.includes('{{param:/name'));
  check('run 1: the recording does not hold the name', recordingText !== '' && !recordingText.includes(firstName));
  check('run 1: the report has an agent.act step', step1?.api === 'agent.act', step1?.api);

  const before = server.requests.length;
  console.log(`\n== run 2: recording kept, server not reset, patient "${secondName}"`);
  const code2 = await runTest(server.port, secondName);
  const step2 = arrangeStep();
  const sent = server.requests.slice(before);
  check('run 2 passed', code2 === 0, `exit ${code2}`);
  check('run 2: the scripted executor did not run', uiActions().length === 0);
  check('run 2: one more state-changing request reached the server, answered 201', sent.length === 1 && sent[0] === 'POST /api/receptions 201', sent.join(', '));
  check('run 2: the report has a network replay step', step2?.label.startsWith('arrange (network replay)') === true, step2?.label);

  const replayed = file ? (JSON.parse(recordingText) as Recording).requests.length : 0;
  console.log('\n== summary (one measurement, scripted executor)');
  console.log(`   UI actions in run 1:            ${modelMode ? 'not counted for a model agent' : (actions[0] ?? 'n/a')}`);
  console.log(`   requests replayed in run 2:     ${sent.length} of ${replayed} recorded`);
  console.log(`   arrange step, run 1 (UI path):  ${step1?.durationMs ?? 'n/a'} ms`);
  console.log(`   arrange step, run 2 (replay):   ${step2?.durationMs ?? 'n/a'} ms`);
  console.log('   A scripted executor taps much faster than a model-driven agent, so a real agent saves more than this.');
} finally {
  server.child.kill();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('\ndemo ok');
