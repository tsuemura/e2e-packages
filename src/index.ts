import { resolve } from 'node:path';
import type { Agent, TestAPI } from 'e2e';
import type { ArrangeBrowser } from './browser.ts';
import { inconsistencyWithRun } from './check.ts';
import { watchCredentials, type Credentials } from './credentials.ts';
import { designPlan, type Designer } from './design.ts';
import type { Operations } from './operations.ts';
import { paramValues, parseParams } from './params.ts';
import { startRecording, type Exchange } from './record.ts';
import { readPageState, replayPlan } from './replay.ts';
import type { Plan } from './plan.ts';
import { arrangeKey, arrangeStore, maxFailures, newArrangeFile } from './store.ts';

export type { Designer } from './design.ts';
export type { Operation, Operations } from './operations.ts';
export type { HttpStep, JsonValue, OperationStep, Plan, PlanStep } from './plan.ts';

/** Same signature as `agent.act`, typed from it so the two cannot drift. */
export type Arrange = Agent['act'];

/** The built-in `Agent` plus `arrange`. */
export type ArrangeAgent = Agent & { arrange: Arrange };

export type ArrangeMode = 'read-write' | 'read-only' | 'off';

export interface ArrangeOptions {
  /**
   * The model that designs a plan from a UI run. Without one, `arrange` replays the
   * plans it finds and is a plain `agent.act` otherwise. `aiDesigner` from `e2e-arrange/ai` makes one from an AI SDK model.
   */
  designer?: Designer;
  /**
   * Other ways to create test data than a request from the page, by name: a
   * seed script, a query, a factory. The designer sees them next to the run's
   * requests and may use them as steps of a plan.
   */
  operations?: Operations;
  /**
   * What the app is, for the plan's key. Defaults to the page's origin, port
   * included, so an app served on another port or URL each run never finds
   * its plans. Give the same value as `app.identity` in the e2e config, or any
   * stable name. Never share one across different apps.
   */
  identity?: string;
  /** Where plans live. Defaults to `.e2e/arrange` under the working directory. */
  dir?: string;
  /**
   * `read-write` replays and designs, `read-only` only replays, `off` always
   * takes the UI path. Defaults to `read-only` when `CI` is set, else `read-write`.
   * The `E2E_ARRANGE` environment variable overrides it for one run.
   */
  mode?: ArrangeMode;
}

/** Adds `arrange` as a plain alias of `agent.act`, for setups with no web target. */
export function addArrange(agent: Agent): ArrangeAgent {
  return { ...agent, arrange: (instruction, options) => agent.act(instruction, options) };
}

const modes: readonly ArrangeMode[] = ['read-write', 'read-only', 'off'];

/**
 * `E2E_ARRANGE` overrides the `mode` option for one run. Why an own variable:
 * a package cannot see e2e's `cache` config or `--no-cache`, so those do not
 * reach `arrange`.
 */
function modeFromEnv(): ArrangeMode | undefined {
  const value = process.env.E2E_ARRANGE;
  if (value === undefined || value === '') return undefined;
  if (!modes.includes(value as ArrangeMode)) {
    throw new Error(`E2E_ARRANGE must be one of ${modes.join(', ')}, got ${JSON.stringify(value)}`);
  }
  return value as ArrangeMode;
}

function arrangeMode(options: ArrangeOptions | undefined): ArrangeMode {
  return modeFromEnv() ?? options?.mode ?? (process.env.CI ? 'read-only' : 'read-write');
}

type Step = <T>(title: string, body: () => T | Promise<T>) => Promise<T>;

function httpOrigin(url: string): string | undefined {
  try {
    const { protocol, origin } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The `arrange` of one test: replays a cached plan when it can, else meets the
 * precondition through the UI and has the designer turn that run into a plan.
 */
export function createArrange(deps: {
  agent: Agent;
  browser: ArrangeBrowser | undefined;
  step: Step;
  /** From `watchCredentials`, started before the page loads. Without it no plan can use `liveHeaders`. */
  credentials?: Credentials | undefined;
  options?: ArrangeOptions;
  /** How long a replay waits for its goal; tests shorten it. */
  goalWaitMs?: number;
}): Arrange {
  const { agent, browser, step } = deps;
  const designer = deps.options?.designer;
  const operations = deps.options?.operations ?? {};
  const { credentials } = deps;
  const mode = arrangeMode(deps.options);
  const store = arrangeStore(resolve(process.cwd(), deps.options?.dir ?? '.e2e/arrange'));

  return async (instruction, options) => {
    if (!browser || mode === 'off') return agent.act(instruction, options);
    // Why one step around everything: the run output then names `arrange` on the
    // line of the `agent.act` inside it, and the report keeps the browser calls
    // made here under this step instead of among the test's own.
    const page = browser;
    return step(`arrange: ${instruction}`, () => run(page, instruction, options));
  };

  async function run(page: ArrangeBrowser, ...[instruction, options]: Parameters<Arrange>): ReturnType<Arrange> {
    const startUrl = await page.url();
    const origin = httpOrigin(startUrl);
    if (!origin) return agent.act(instruction, options);

    const { keyInput, slots } = parseParams(options?.params);
    const params = paramValues(slots);
    const key = arrangeKey(deps.options?.identity ?? origin, instruction, keyInput);
    const file = (await store.load(key)) ?? newArrangeFile(origin, instruction, null, 0);

    const { plan } = file;
    let { failures, lastFailure } = file;
    if (plan) {
      const replayed = await step('replay plan', () =>
        replayPlan(page, origin, plan, params, { operations, credentials, goalWaitMs: deps.goalWaitMs }),
      );
      if (replayed.ok) {
        // Reaching the goal is the only proof of a plan, so only here does the count go back to 0.
        if (mode === 'read-write' && (failures > 0 || lastFailure)) {
          await store.save(key, newArrangeFile(origin, instruction, plan, 0)).catch(() => {});
        }
        return replayed.result;
      }
      // The replay may have moved the page; the UI path starts where this call did.
      await page.goto(startUrl).catch(() => {});
      // Nothing is written yet: if the UI run fails too, the plan stays for the next run.
      failures += 1;
      lastFailure = `replay: ${replayed.reason}`;
    }
    if (mode !== 'read-write') return agent.act(instruction, options);
    if (!designer || failures >= maxFailures) {
      const result = await agent.act(instruction, options);
      // With no designer to replace it, a plan survives one failed replay: the data may have been the cause.
      const kept = failures >= maxFailures ? null : plan;
      if (plan) await store.save(key, newArrangeFile(origin, instruction, kept, failures, lastFailure)).catch(() => {});
      return result;
    }

    const recorder = await startRecording(page, origin, credentials);
    let result: Awaited<ReturnType<Arrange>>;
    try {
      result = await agent.act(instruction, options);
    } catch (error) {
      await recorder.stop().catch(() => {});
      throw error;
    }
    const exchanges = await recorder.stop();
    // The UI run already met the precondition, so nothing below may fail the test.
    const designed = await step('design plan', () =>
      designFile({ browser: page, designer, operations, instruction, params, startUrl, exchanges }),
    );
    const saved =
      'plan' in designed
        ? newArrangeFile(origin, instruction, designed.plan, failures, lastFailure)
        : newArrangeFile(origin, instruction, null, failures + 1, designed.reason);
    await store.save(key, saved).catch(() => {});
    return result;
  }
}

/** A passed design, or why it failed. */
type Designed = { plan: Plan } | { reason: string };

async function designFile(input: {
  browser: ArrangeBrowser;
  designer: Designer;
  operations: Operations;
  instruction: string;
  params: Readonly<Record<string, string>>;
  startUrl: string;
  exchanges: readonly Exchange[];
}): Promise<Designed> {
  const { browser, designer, operations, instruction, params, startUrl, exchanges } = input;
  try {
    const end = await readPageState(browser);
    const { pathname, search } = new URL(startUrl);
    const plan = await designPlan(designer, {
      instruction,
      params,
      startPath: `${pathname}${search}`,
      exchanges,
      end,
      operations,
    });
    // Why before saving: a wrong design costs a failed replay later, and the run it came from can tell now.
    const reason = inconsistencyWithRun(plan, params, exchanges, end, Object.keys(operations));
    return reason === undefined ? { plan } : { reason: `design: ${reason}` };
  } catch (error) {
    // A designer that throws or answers rubbish is a failed design, not a failed test.
    return { reason: `design: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Returns `test` with an `agent` fixture that also has `arrange`. Call it once,
 * in the fixtures file, on the `test` your engine package exports. It needs a
 * web target: the override reads the `browser` fixture, and the config must
 * have an engine that provides it.
 */
export function withArrange<Fixtures extends { readonly agent: Agent }, Worker>(
  test: TestAPI<Fixtures, Worker>,
  options?: ArrangeOptions,
): TestAPI<Fixtures & { readonly agent: ArrangeAgent }, Worker> {
  // Why: `extend` keeps the type of a fixture named like a built-in, so its
  // result is still typed with the plain `Agent`; only the value gains
  // `arrange`. The input is widened to the concrete `TestAPI` because
  // `extend` cannot check an override against generic fixture types.
  const widened = test as unknown as TestAPI;
  const agentFixture = async (
    { agent, browser }: { agent: Agent; browser: ArrangeBrowser | undefined },
    use: (value: ArrangeAgent) => Promise<void>,
  ) => {
    // Why here and not at the first `arrange`: the token a replay needs is on
    // requests the page makes before that call, such as the ones on load.
    const credentials =
      browser && arrangeMode(options) !== 'off' ? await watchCredentials(browser).catch(() => undefined) : undefined;
    const arrange = createArrange({
      agent,
      browser,
      credentials,
      step: (title, body) => widened.step(title, body),
      ...(options && { options }),
    });
    await use({ ...agent, arrange });
  };
  // The fixture must destructure its parameter: e2e reads the names from it.
  return widened.extend({ agent: agentFixture } as never) as unknown as TestAPI<
    Fixtures & { readonly agent: ArrangeAgent },
    Worker
  >;
}
