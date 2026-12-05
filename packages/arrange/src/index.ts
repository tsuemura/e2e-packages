import { resolve } from 'node:path';
import type { ActResult, Agent, TestAPI } from 'e2e';
import type { ArrangeBrowser } from './browser.ts';
import { startRecording } from './record.ts';
import { parseParams } from './params.ts';
import { newRecording, recordingKey, recordingStore } from './recording.ts';
import { replayRecording } from './replay.ts';
import { templateRecording } from './template.ts';

/** Same signature as `agent.act`, typed from it so the two cannot drift. */
export type Arrange = Agent['act'];

/** The built-in `Agent` plus `arrange`. */
export type ArrangeAgent = Agent & { arrange: Arrange };

export type ArrangeMode = 'read-write' | 'read-only' | 'off';

export interface ArrangeOptions {
  /** Where recordings live. Defaults to `.e2e/arrange` under the working directory. */
  dir?: string;
  /**
   * `read-write` replays and records, `read-only` only replays, `off` always
   * takes the UI path. Defaults to `read-only` when `CI` is set, else `read-write`.
   */
  mode?: ArrangeMode;
}

/** Adds `arrange` as a plain alias of `agent.act`, for setups with no web target. */
export function addArrange(agent: Agent): ArrangeAgent {
  return { ...agent, arrange: (instruction, options) => agent.act(instruction, options) };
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

/** The `arrange` of one test: replays a recording when it can, else meets the precondition through the UI. */
export function createArrange(deps: {
  agent: Agent;
  browser: ArrangeBrowser | undefined;
  step: Step;
  options?: ArrangeOptions;
}): Arrange {
  const { agent, browser, step } = deps;
  const mode = deps.options?.mode ?? (process.env.CI ? 'read-only' : 'read-write');
  const store = recordingStore(resolve(process.cwd(), deps.options?.dir ?? '.e2e/arrange'));

  return async (instruction, options) => {
    if (!browser || mode === 'off') return agent.act(instruction, options);
    const origin = httpOrigin(await browser.url());
    if (!origin) return agent.act(instruction, options);

    const { keyInput, slots } = parseParams(options?.params);
    const slotPaths = [...slots.keys()];
    const key = recordingKey(origin, instruction, keyInput);
    const recording = await store.load(key, slotPaths);
    if (recording) {
      const replayed = await step(`arrange (network replay): ${instruction}`, () =>
        replayRecording(browser, recording, slots),
      );
      if (replayed) return replayed;
    }
    if (mode === 'read-only') return agent.act(instruction, options);

    const recorder = await startRecording(browser, origin);
    let result: ActResult;
    try {
      result = await agent.act(instruction, options);
    } catch (error) {
      await recorder.stop().catch(() => {});
      throw error;
    }
    const requests = await recorder.stop();
    // Nothing is saved when the values cannot be templated faithfully: the
    // UI path already met the precondition, and a stale recording must go.
    const templated =
      requests.length > 0 ? templateRecording({ requests, endUrl: await browser.url() }, slots) : undefined;
    if (templated) {
      await store.save(key, newRecording(origin, instruction, templated.requests, templated.endUrl, slotPaths));
    } else if (recording) {
      await store.remove(key);
    }
    return result;
  };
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
    const arrange = createArrange({
      agent,
      browser,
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
