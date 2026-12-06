import { cp, mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unique, type ActResult, type Agent } from 'e2e';
import { describe, expect, it, vi } from 'vitest';
import type { ArrangeBrowser, InterceptedRoute } from '../../src/browser.ts';
import { watchCredentials } from '../../src/credentials.ts';
import { createArrange, type ArrangeMode, type Operations } from '../../src/index.ts';
import { parseParams } from '../../src/params.ts';
import type { Plan } from '../../src/plan.ts';
import { arrangeKey, arrangeStore, newArrangeFile } from '../../src/store.ts';

const origin = 'http://localhost:3000';
const actResult = { summary: 'ui', modelCalls: 1, actions: 2 } as unknown as ActResult;

// The app: POST /api/items answers a server-issued id, and /items/<id> shows the item.
const plan: Plan = {
  steps: [
    {
      method: 'POST',
      url: '/api/items',
      headers: { 'content-type': 'application/json' },
      body: { name: '{{param:name}}' },
      expectStatus: 201,
      capture: { id: '/id' },
    },
  ],
  open: '/items/{{capture:id}}',
  goal: { url: '/items/{{capture:id}}', texts: ['Item {{capture:id}}', '{{param:name}}'] },
};
const withName = (name: string) => ({ params: { name: unique(name) } });
const instruction = 'add an item named {name}';

type Handler = (route: InterceptedRoute) => void | Promise<void>;
type Sent = { method: string; url: string; headers: Record<string, string>; body: string | null };

function fakeBrowser(options: {
  page: string;
  /** What the page at a path shows, given how many times its text was read. */
  textOf?: (path: string, reads: number) => string;
  send?: (request: Sent) => { status: number; text: string } | Error;
}) {
  let current = options.page;
  // Like the real browser: the route registered last sees a request first, and `fallback` hands it to the one before.
  const routes: { pattern: RegExp; handler: Handler }[] = [];
  /** The headers each `continue` sent on, `undefined` ones dropped. */
  const continued: Record<string, string>[] = [];
  let reads = 0;
  const sent: Sent[] = [];
  const navigations: string[] = [];
  const browser: ArrangeBrowser = {
    url: async () => current,
    goto: async (url) => {
      navigations.push(url);
      current = url;
      reads = 0;
    },
    reload: async () => {},
    evaluate: (async (_fn: unknown, arg: Sent | null) => {
      if (arg === null) {
        const { pathname } = new URL(current);
        return { title: 'Title', text: options.textOf?.(pathname, reads++) ?? '' };
      }
      sent.push(arg);
      const answer = options.send?.(arg) ?? { status: 200, text: '{}' };
      if (answer instanceof Error) throw answer;
      return answer;
    }) as ArrangeBrowser['evaluate'],
    route: async (pattern, handler) => {
      routes.push({ pattern, handler });
    },
    unroute: async (pattern) => {
      for (let at = routes.length - 1; at >= 0; at--) {
        if (routes[at]?.pattern.source === pattern.source) routes.splice(at, 1);
      }
    },
  };
  /** The page makes a request; resolves with what the route did to it. */
  async function pageSends(
    method: string,
    path: string,
    answer: { status?: number; contentType?: string; body?: string; headers?: Record<string, string>; postData?: string } = {},
  ) {
    const decisions: string[] = [];
    const matching = routes.filter(({ pattern }) => pattern.test(`${origin}${path}`)).toReversed();
    let next = 0;
    const route: InterceptedRoute = {
      request: {
        url: `${origin}${path}`,
        method,
        headers: answer.headers ?? {},
        ...(answer.postData !== undefined && { postData: answer.postData }),
      },
      fetch: async () => ({
        status: answer.status ?? 200,
        headers: { 'content-type': answer.contentType ?? 'application/json' },
        body: async () => new TextEncoder().encode(answer.body ?? '{}'),
      }),
      fulfill: async () => {
        decisions.push('fulfill');
      },
      continue: async (overrides) => {
        decisions.push('continue');
        const headers = Object.entries(overrides?.headers ?? route.request.headers);
        continued.push(Object.fromEntries(headers.filter((entry): entry is [string, string] => entry[1] !== undefined)));
      },
      fallback: async () => {
        const handler = matching[next++]?.handler;
        if (handler) await handler(route);
        else decisions.push('network');
      },
    };
    if (matching.length === 0) throw new Error('no route is registered');
    await route.fallback();
    return decisions;
  }
  const go = (path: string) => {
    current = `${origin}${path}`;
  };
  /** Whether the recorder's route is on. The credentials watcher has its own, on for the whole test. */
  const isRouting = () => routes.some(({ pattern }) => pattern.source.includes('localhost'));
  return { browser, sent, navigations, continued, pageSends, go, isRouting };
}

async function setup(
  options: {
    mode?: ArrangeMode;
    page?: string;
    noBrowser?: boolean;
    noDesigner?: boolean;
    /** Watch the page's credential headers, as the fixture does. */
    watch?: boolean;
    identity?: string;
    designed?: unknown;
    operations?: Operations;
    textOf?: Parameters<typeof fakeBrowser>[0]['textOf'];
    send?: Parameters<typeof fakeBrowser>[0]['send'];
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'arrange-flow-'));
  const fake = fakeBrowser({
    page: options.page ?? `${origin}/`,
    textOf: options.textOf ?? ((path, _reads) => (path.startsWith('/items/') ? 'Item 1\nAda' : '')),
    ...(options.send && { send: options.send }),
  });
  const agent = { act: vi.fn(async () => actResult) } as unknown as Agent & { act: ReturnType<typeof vi.fn> };
  const designer = vi.fn(async (_prompt: string) => JSON.stringify(options.designed ?? plan));
  const steps: string[] = [];
  const arrange = createArrange({
    agent,
    browser: options.noBrowser ? undefined : fake.browser,
    ...(options.watch && { credentials: await watchCredentials(fake.browser) }),
    step: async (title, body) => {
      steps.push(title);
      return body();
    },
    options: {
      dir,
      mode: options.mode ?? 'read-write',
      ...(!options.noDesigner && { designer }),
      ...(options.identity && { identity: options.identity }),
      ...(options.operations && { operations: options.operations }),
    },
    goalWaitMs: 30,
  });
  const store = arrangeStore(dir);
  const keyFor = (name = 'Ada') => arrangeKey(origin, instruction, parseParams(withName(name).params).keyInput);
  const files = () => readdir(dir).catch(() => []);
  /** What `act` does for the UI run: the page posts, then lands on the item page. */
  const uiRunCreates = (name: string, id: number, status = 201) =>
    agent.act.mockImplementation(async () => {
      await fake.pageSends('POST', '/api/items', {
        status,
        body: JSON.stringify({ id }),
        headers: { 'content-type': 'application/json', cookie: 'sid=secret' },
        postData: JSON.stringify({ name }),
      });
      await fake.pageSends('GET', `/items/${id}`, { contentType: 'text/html', body: '<h1>Item</h1>' });
      fake.go(`/items/${id}`);
      return actResult;
    });
  return { arrange, agent, designer, steps, store, keyFor, files, dir, uiRunCreates, ...fake };
}

describe('arrange without a plan', () => {
  it('runs act, shows the designer the run, and saves the plan it designed', async () => {
    const t = await setup();
    t.uiRunCreates('Ada', 1);

    await expect(t.arrange(instruction, withName('Ada'))).resolves.toBe(actResult);

    expect(await t.store.load(t.keyFor())).toEqual(newArrangeFile(origin, instruction, plan, 0));
    expect(t.designer).toHaveBeenCalledTimes(1);
    const prompt = t.designer.mock.calls[0]?.[0] ?? '';
    expect(prompt).toContain(instruction);
    expect(prompt).toContain('"name":"Ada"');
    expect(prompt).toContain('/api/items');
    expect(prompt).toContain('{\\"id\\":1}');
    expect(prompt).toContain('Item 1');
    expect(prompt).not.toContain('sid=secret');
    expect(t.isRouting()).toBe(false);
    expect(t.steps).toEqual([`arrange: ${instruction}`, 'design plan']);
  });

  it('records every method and hands each request on to the network', async () => {
    const t = await setup();
    t.agent.act.mockImplementation(async () => {
      expect(await t.pageSends('GET', '/items/1')).toEqual(['fulfill']);
      expect(await t.pageSends('POST', '/api/items', { status: 201 })).toEqual(['fulfill']);
      return actResult;
    });

    await t.arrange(instruction, withName('Ada'));
  });

  it('is a plain act without a designer', async () => {
    const t = await setup({ noDesigner: true });
    const options = { maxSteps: 3 };

    await t.arrange(instruction, options);

    expect(t.agent.act).toHaveBeenCalledWith(instruction, options);
    expect(t.isRouting()).toBe(false);
    expect(await t.files()).toEqual([]);
  });

  it('rethrows the error act throws, designs nothing, and stops recording', async () => {
    const t = await setup();
    const failure = new Error('step failed');
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('POST', '/api/items', { status: 201 });
      throw failure;
    });

    await expect(t.arrange(instruction, withName('Ada'))).rejects.toBe(failure);

    expect(t.designer).not.toHaveBeenCalled();
    expect(t.isRouting()).toBe(false);
    expect(await t.files()).toEqual([]);
  });
});

/** The saved file, with `lastFailure` split off so a test can match the reason loosely. */
async function loaded(t: Awaited<ReturnType<typeof setup>>, name = 'Ada') {
  const { lastFailure, ...file } = (await t.store.load(t.keyFor(name)))!;
  return { file, lastFailure };
}

describe('a design that does not hold', () => {
  const inconsistent = { ...plan, steps: [{ ...plan.steps[0]!, expectStatus: 200 }] };

  it('is not saved, and counts a failure', async () => {
    const t = await setup({ designed: inconsistent });
    t.uiRunCreates('Ada', 1);

    await expect(t.arrange(instruction, withName('Ada'))).resolves.toBe(actResult);

    const { file, lastFailure } = await loaded(t);
    expect(file).toEqual(newArrangeFile(origin, instruction, null, 1));
    expect(lastFailure).toBe('design: step 1 expects status 200, the run saw 201');
  });

  it.each([
    ['throws', async () => Promise.reject(new Error('model offline'))],
    ['answers rubbish', async () => 'I would rather not'],
    ['answers a plan with an absolute url', async () => JSON.stringify({ ...plan, open: 'https://evil.example/' })],
  ])('never fails the test when the designer %s', async (_name, answer) => {
    const t = await setup();
    t.designer.mockImplementation(answer);
    t.uiRunCreates('Ada', 1);

    await expect(t.arrange(instruction, withName('Ada'))).resolves.toBe(actResult);

    const { file, lastFailure } = await loaded(t);
    expect(file).toEqual(newArrangeFile(origin, instruction, null, 1));
    expect(lastFailure).toMatch(/^design: /);
  });

  it('gives up after two failures: the third call is a plain act', async () => {
    const t = await setup({ designed: inconsistent });
    t.uiRunCreates('Ada', 1);
    await t.arrange(instruction, withName('Ada'));
    await t.arrange(instruction, withName('Ada'));
    expect(t.designer).toHaveBeenCalledTimes(2);

    t.agent.act.mockReset();
    t.agent.act.mockResolvedValue(actResult);
    await t.arrange(instruction, withName('Ada'));

    expect(t.designer).toHaveBeenCalledTimes(2);
    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.isRouting()).toBe(false);
    expect((await loaded(t)).file).toEqual(newArrangeFile(origin, instruction, null, 2));
  });

  it('keeps the count when a design holds: only a replay that reaches its goal clears it', async () => {
    const t = await setup();
    await t.store.save(t.keyFor(), newArrangeFile(origin, instruction, null, 1, 'design: earlier'));
    t.uiRunCreates('Ada', 1);

    await t.arrange(instruction, withName('Ada'));

    expect(await t.store.load(t.keyFor())).toEqual(newArrangeFile(origin, instruction, plan, 1, 'design: earlier'));
  });
});

async function withPlan(options: Parameters<typeof setup>[0] = {}) {
  const t = await setup({
    send: () => ({ status: 201, text: '{"id":5}' }),
    textOf: (path) => {
      const id = /^\/items\/(\d+)$/.exec(path)?.[1];
      return id ? `Item ${id}\nGrace` : '';
    },
    ...options,
  });
  await t.store.save(t.keyFor('Grace'), newArrangeFile(origin, instruction, plan, 0));
  return t;
}

describe('arrange with a cached plan', () => {
  it('sends the steps with this run\'s value, opens the captured page, and never calls act or the designer', async () => {
    const t = await withPlan();

    const result = await t.arrange(instruction, withName('Grace'));

    expect(t.sent).toEqual([
      { method: 'POST', url: '/api/items', headers: { 'content-type': 'application/json' }, body: '{"name":"Grace"}' },
    ]);
    expect(t.navigations).toEqual([`${origin}/items/5`]);
    expect(t.agent.act).not.toHaveBeenCalled();
    expect(t.designer).not.toHaveBeenCalled();
    expect(result).toMatchObject({ modelCalls: 0, actions: 0 });
    expect(t.steps).toEqual([`arrange: ${instruction}`, 'replay plan']);
  });

  it('waits for a page that renders late', async () => {
    const t = await withPlan({ textOf: (path, reads) => (path === '/items/5' && reads >= 1 ? 'Item 5\nGrace' : '') });

    await t.arrange(instruction, withName('Grace'));

    expect(t.agent.act).not.toHaveBeenCalled();
  });

  it('counts a redirect as the 3xx it expects', async () => {
    const redirecting: Plan = {
      steps: [{ method: 'POST', url: '/api/items', expectStatus: 302 }],
      open: '/items/1',
      goal: { url: '/items/1', texts: ['Item 1'] },
    };
    const t = await withPlan({ send: () => ({ status: 0, text: '' }) });
    await t.store.save(t.keyFor('Grace'), newArrangeFile(origin, instruction, redirecting, 0));

    await t.arrange(instruction, withName('Grace'));

    expect(t.agent.act).not.toHaveBeenCalled();
  });

  it.each([
    ['answers another status', { send: () => ({ status: 500, text: '{}' }) }],
    ['throws', { send: () => new Error('offline') }],
    ['answers with no id to capture', { send: () => ({ status: 201, text: '{}' }) }],
    ['lands on a page without the goal', { textOf: () => 'Something else' }],
  ])('falls back to the UI when the replay %s, from the page the call started on', async (_name, scripted) => {
    const t = await withPlan(scripted);
    t.uiRunCreates('Grace', 6);
    const uiRun = t.agent.act.getMockImplementation() as () => Promise<ActResult>;
    const startedOn: string[] = [];
    t.agent.act.mockImplementation(async () => {
      startedOn.push(await t.browser.url());
      return uiRun();
    });

    await expect(t.arrange(instruction, withName('Grace'))).resolves.toBe(actResult);

    expect(startedOn).toEqual([`${origin}/`]);
    expect(t.designer).toHaveBeenCalledTimes(1);
  });

  it('replaces the failed plan with the redesigned one, keeping the count and the reason', async () => {
    const t = await withPlan({ send: () => ({ status: 500, text: '{}' }) });
    t.uiRunCreates('Grace', 6);

    await t.arrange(instruction, withName('Grace'));

    expect(await t.store.load(t.keyFor('Grace'))).toEqual(
      newArrangeFile(origin, instruction, plan, 1, 'replay: step 1 answered 500, expected 201'),
    );
  });

  it('counts the failed replay and, when the redesign fails too, gives up with no plan', async () => {
    const t = await withPlan({ send: () => ({ status: 500, text: '{}' }) });
    t.designer.mockRejectedValue(new Error('model offline'));

    await t.arrange(instruction, withName('Grace'));

    expect(await t.store.load(t.keyFor('Grace'))).toEqual(
      newArrangeFile(origin, instruction, null, 2, 'design: model offline'),
    );
    t.agent.act.mockClear();
    await t.arrange(instruction, withName('Grace'));
    expect(t.designer).toHaveBeenCalledTimes(1);
    expect(t.agent.act).toHaveBeenCalledTimes(1);
  });

  it('writes nothing before the UI run, and keeps the plan when act throws', async () => {
    const t = await withPlan({ send: () => ({ status: 409, text: '{}' }) });
    const failure = new Error('ui failed');
    t.agent.act.mockImplementation(async () => {
      expect(await t.store.load(t.keyFor('Grace'))).toEqual(newArrangeFile(origin, instruction, plan, 0));
      throw failure;
    });

    await expect(t.arrange(instruction, withName('Grace'))).rejects.toBe(failure);

    expect(await t.store.load(t.keyFor('Grace'))).toEqual(newArrangeFile(origin, instruction, plan, 0));
  });

  it('keeps counting when a design passes but its plan never reaches the goal, and gives up at two', async () => {
    // The replay opens item 5, which never shows the goal; the UI run makes item 6, which does.
    const t = await withPlan({ textOf: (path) => (path === '/items/6' ? 'Item 6\nGrace' : 'Something else') });
    t.uiRunCreates('Grace', 6);

    await t.arrange(instruction, withName('Grace'));
    expect((await loaded(t, 'Grace')).file).toEqual(newArrangeFile(origin, instruction, plan, 1));

    t.agent.act.mockResolvedValue(actResult);
    await t.arrange(instruction, withName('Grace'));
    const { file, lastFailure } = await loaded(t, 'Grace');
    expect(file).toEqual(newArrangeFile(origin, instruction, null, 2));
    expect(lastFailure).toMatch(/^replay: /);
    expect(t.designer).toHaveBeenCalledTimes(1);
  });

  it('keeps the plan through one failed replay without a designer, and drops it at the second', async () => {
    const t = await withPlan({ send: () => ({ status: 500, text: '{}' }), noDesigner: true });
    const reason = 'replay: step 1 answered 500, expected 201';

    await t.arrange(instruction, withName('Grace'));
    expect(await t.store.load(t.keyFor('Grace'))).toEqual(newArrangeFile(origin, instruction, plan, 1, reason));

    await t.arrange(instruction, withName('Grace'));
    expect(await t.store.load(t.keyFor('Grace'))).toEqual(newArrangeFile(origin, instruction, null, 2, reason));
  });

  it('cuts a long reason', async () => {
    const t = await withPlan({ send: () => ({ status: 500, text: '{}' }) });
    t.designer.mockRejectedValue(new Error('x'.repeat(1000)));

    await t.arrange(instruction, withName('Grace'));

    expect((await t.store.load(t.keyFor('Grace')))?.lastFailure?.length).toBeLessThan(320);
  });

  it('clears the count and the reason once a replay reaches its goal', async () => {
    const t = await withPlan();
    await t.store.save(t.keyFor('Grace'), newArrangeFile(origin, instruction, plan, 1, 'design: old'));

    await t.arrange(instruction, withName('Grace'));

    expect(await t.store.load(t.keyFor('Grace'))).toEqual(newArrangeFile(origin, instruction, plan, 0));
  });

  it('read-only does not clear the count after a good replay', async () => {
    const t = await withPlan({ mode: 'read-only' });
    await t.store.save(t.keyFor('Grace'), newArrangeFile(origin, instruction, plan, 1, 'design: old'));

    await t.arrange(instruction, withName('Grace'));

    expect(await t.store.load(t.keyFor('Grace'))).toEqual(newArrangeFile(origin, instruction, plan, 1, 'design: old'));
  });

  it('does not use a plan made for another origin', async () => {
    const t = await withPlan({ page: 'http://localhost:4000/' });

    await t.arrange(instruction, withName('Grace'));

    expect(t.sent).toEqual([]);
    expect(t.agent.act).toHaveBeenCalledTimes(1);
  });

  it('uses a plan made on another port when both runs name the same identity', async () => {
    const first = await setup({ identity: 'items-app' });
    first.uiRunCreates('Ada', 1);
    await first.arrange(instruction, withName('Ada'));
    const [file] = await first.files();

    const second = await setup({
      identity: 'items-app',
      page: 'http://localhost:4000/',
      textOf: (path) => (path === '/items/7' ? 'Item 7\nGrace' : ''),
      send: () => ({ status: 201, text: '{"id":7}' }),
    });
    await cp(join(first.dir, file!), join(second.dir, file!));
    await second.arrange(instruction, withName('Grace'));

    expect(second.agent.act).not.toHaveBeenCalled();
    expect(second.navigations).toEqual(['http://localhost:4000/items/7']);
  });
});

const seeded = (t: Awaited<ReturnType<typeof setup>>) =>
  t.store.save(t.keyFor(), newArrangeFile(origin, instruction, plan, 0));

describe('modes and passthrough', () => {
  it('E2E_ARRANGE overrides the mode option for one run', async () => {
    vi.stubEnv('E2E_ARRANGE', 'off');
    try {
      const t = await setup({ mode: 'read-write' });
      await seeded(t);

      await t.arrange(instruction, withName('Ada'));

      expect(t.sent).toEqual([]);
      expect(t.designer).not.toHaveBeenCalled();
      expect(t.agent.act).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('refuses an E2E_ARRANGE that is not a mode', async () => {
    vi.stubEnv('E2E_ARRANGE', 'no');
    try {
      await expect(setup()).rejects.toThrow('E2E_ARRANGE must be one of read-write, read-only, off, got "no"');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('read-only replays but never designs or writes', async () => {
    const t = await setup({ mode: 'read-only', send: () => ({ status: 201, text: '{"id":1}' }) });
    await seeded(t);
    await t.arrange(instruction, withName('Ada'));
    expect(t.agent.act).not.toHaveBeenCalled();
  });

  it('read-only keeps the file when the replay fails, and runs act without recording', async () => {
    const t = await setup({ mode: 'read-only', send: () => ({ status: 500, text: '{}' }) });
    await seeded(t);
    t.agent.act.mockImplementation(async () => {
      expect(t.isRouting()).toBe(false);
      return actResult;
    });

    await t.arrange(instruction, withName('Ada'));

    expect(await t.store.load(t.keyFor())).toEqual(newArrangeFile(origin, instruction, plan, 0));
    expect(t.designer).not.toHaveBeenCalled();
  });

  it('off calls act and touches neither the store nor the browser', async () => {
    const t = await setup({ mode: 'off' });
    await seeded(t);

    await expect(t.arrange(instruction, withName('Ada'))).resolves.toBe(actResult);

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.sent).toEqual([]);
    expect(t.designer).not.toHaveBeenCalled();
  });

  it('calls act when there is no browser', async () => {
    const t = await setup({ noBrowser: true });
    await expect(t.arrange(instruction, { maxSteps: 1 })).resolves.toBe(actResult);
    expect(t.agent.act).toHaveBeenCalledWith(instruction, { maxSteps: 1 });
    expect(await t.files()).toEqual([]);
  });

  it('calls act and writes nothing when the page has no http origin yet', async () => {
    const t = await setup({ page: 'about:blank' });
    await t.arrange(instruction);
    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.isRouting()).toBe(false);
    expect(await t.files()).toEqual([]);
  });
});

// The same item through a seed script instead of the page's POST.
const seededPlan: Plan = {
  steps: [{ operation: 'seedItem', input: { name: '{{param:name}}' }, capture: { id: '/id' } }],
  open: '/items/{{capture:id}}',
  goal: { url: '/items/{{capture:id}}', texts: ['Item {{capture:id}}', '{{param:name}}'] },
};

function seedItem(run: (input: unknown) => unknown = () => ({ id: 5 })) {
  const calls: unknown[] = [];
  const operations: Operations = {
    seedItem: {
      description: 'Creates an item straight in the store.',
      input: { name: 'the item name' },
      run: (input) => {
        calls.push(input);
        return run(input);
      },
    },
  };
  return { operations, calls };
}

describe('arrange with operations', () => {
  it('shows the designer the operations and saves a plan that calls one', async () => {
    const { operations, calls } = seedItem();
    const t = await setup({ operations, designed: seededPlan });
    t.uiRunCreates('Ada', 1);

    await t.arrange(instruction, withName('Ada'));

    const prompt = t.designer.mock.calls[0]?.[0] ?? '';
    expect(prompt).toContain('seedItem');
    expect(prompt).toContain('Creates an item straight in the store.');
    expect(prompt).toContain('the item name');
    expect(await t.store.load(t.keyFor())).toEqual(newArrangeFile(origin, instruction, seededPlan, 0));
    expect(calls).toEqual([]);
  });

  it('does not mention operations to the designer when none are registered', async () => {
    const t = await setup();
    t.uiRunCreates('Ada', 1);

    await t.arrange(instruction, withName('Ada'));

    expect(t.designer.mock.calls[0]?.[0]).not.toContain('operation');
  });

  it('does not save a plan that calls an operation nobody registered', async () => {
    const t = await setup({ designed: seededPlan });
    t.uiRunCreates('Ada', 1);

    await t.arrange(instruction, withName('Ada'));

    expect(await t.store.load(t.keyFor())).toMatchObject({ plan: null, failures: 1 });
  });

  it('replays by running the operation with this run\'s value, sends no request, and opens the captured page', async () => {
    const { operations, calls } = seedItem();
    const t = await setup({ operations, textOf: (path) => (path === '/items/5' ? 'Item 5\nGrace' : '') });
    await t.store.save(t.keyFor(), newArrangeFile(origin, instruction, seededPlan, 0));

    const result = await t.arrange(instruction, withName('Grace'));

    expect(calls).toEqual([{ name: 'Grace' }]);
    expect(t.sent).toEqual([]);
    expect(t.navigations).toEqual([`${origin}/items/5`]);
    expect(t.agent.act).not.toHaveBeenCalled();
    expect(result).toMatchObject({ modelCalls: 0, actions: 0 });
  });

  it('awaits an operation that answers later', async () => {
    const { operations } = seedItem(async () => ({ id: 5 }));
    const t = await setup({ operations, textOf: (path) => (path === '/items/5' ? 'Item 5\nGrace' : '') });
    await t.store.save(t.keyFor(), newArrangeFile(origin, instruction, seededPlan, 0));

    await t.arrange(instruction, withName('Grace'));

    expect(t.agent.act).not.toHaveBeenCalled();
  });

  it.each([
    ['throws', () => { throw new Error('no database'); }, /operation seedItem.*no database/],
    ['returns nothing to capture from', () => undefined, /nothing at \/id/],
  ])('falls back to the UI when the operation %s', async (_name, run, reason) => {
    const { operations } = seedItem(run);
    const t = await setup({ operations, noDesigner: true });
    await t.store.save(t.keyFor(), newArrangeFile(origin, instruction, seededPlan, 0));

    await expect(t.arrange(instruction, withName('Grace'))).resolves.toBe(actResult);

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect((await t.store.load(t.keyFor()))?.lastFailure).toMatch(reason);
  });

  it('falls back to the UI when the plan calls an operation that is no longer registered', async () => {
    const t = await setup({ noDesigner: true });
    await t.store.save(t.keyFor(), newArrangeFile(origin, instruction, seededPlan, 0));

    await expect(t.arrange(instruction, withName('Grace'))).resolves.toBe(actResult);

    expect((await t.store.load(t.keyFor()))?.lastFailure).toMatch(/seedItem.*not registered/);
  });
});

const keyOf = (params: Parameters<typeof parseParams>[0]) =>
  arrangeKey(origin, instruction, parseParams(params).keyInput);

/** The UI run of an app whose own code adds the token to its POST. */
const uiRunCreatesWithToken = (t: Awaited<ReturnType<typeof setup>>, token: string) =>
  t.agent.act.mockImplementation(async () => {
    await t.pageSends('POST', '/api/items', {
      status: 201,
      body: JSON.stringify({ id: 1 }),
      headers: { 'content-type': 'application/json', authorization: token },
      postData: JSON.stringify({ name: 'Ada' }),
    });
    t.go('/items/1');
    return actResult;
  });

describe('arrange in an app that sends a token itself', () => {
  const tokenPlan: Plan = {
    ...plan,
    steps: [{ ...plan.steps[0], liveHeaders: ['authorization'] } as Plan['steps'][number]],
  };
  const marker = 'x-e2e-arrange-live';
  it('tells the designer the header was there, never its value, and saves a plan that names it', async () => {
    const t = await setup({ watch: true, designed: tokenPlan });
    uiRunCreatesWithToken(t, 'Bearer tok-1');

    await t.arrange(instruction, withName('Ada'));

    const prompt = t.designer.mock.calls[0]?.[0] ?? '';
    expect(prompt).toContain('"hiddenHeaders"');
    expect(prompt).toContain('liveHeaders');
    expect(prompt).not.toContain('tok-1');
    expect(await t.store.load(t.keyFor())).toEqual(newArrangeFile(origin, instruction, tokenPlan, 0));
    expect(JSON.stringify(await t.store.load(t.keyFor()))).not.toContain('tok-1');
  });

  it('does not mention live headers to the designer when the run sent no credential header', async () => {
    const t = await setup({ watch: true });
    t.uiRunCreates('Ada', 1);

    await t.arrange(instruction, withName('Ada'));

    expect(t.designer.mock.calls[0]?.[0]).not.toContain('iveHeaders');
  });

  it('does not save a plan that leaves the token out of a request that carried one', async () => {
    const t = await setup({ watch: true, designed: plan });
    uiRunCreatesWithToken(t, 'Bearer tok-1');

    await t.arrange(instruction, withName('Ada'));

    const file = await t.store.load(t.keyFor());
    expect(file).toMatchObject({ plan: null, failures: 1 });
    expect(file?.lastFailure).toContain('authorization');
  });

  it('does not save a plan that takes a header the request did not carry', async () => {
    const t = await setup({ watch: true, designed: tokenPlan });
    t.uiRunCreates('Ada', 1);

    await t.arrange(instruction, withName('Ada'));

    expect(await t.store.load(t.keyFor())).toMatchObject({ plan: null, failures: 1 });
  });

  it('replays with the token the page last sent, added on the way out and never handed to the page', async () => {
    const t = await setup({
      watch: true,
      textOf: (path) => (path === '/items/4' ? 'Item 4\nGrace' : ''),
      send: () => ({ status: 201, text: '{"id":4}' }),
    });
    await t.store.save(t.keyFor(), newArrangeFile(origin, instruction, tokenPlan, 0));
    // The page loads its data, and later again with a refreshed token.
    expect(await t.pageSends('GET', '/api/me', { headers: { authorization: 'Bearer old' } })).toEqual(['network']);
    await t.pageSends('GET', '/api/me', { headers: { authorization: 'Bearer fresh' } });

    await t.arrange(instruction, withName('Grace'));

    expect(t.agent.act).not.toHaveBeenCalled();
    expect(t.sent[0]?.headers).toEqual({ 'content-type': 'application/json', [marker]: 'authorization' });
    // The request the page then makes, as the watcher's route sees it.
    expect(await t.pageSends('POST', '/api/items', { headers: t.sent[0]?.headers ?? {} })).toEqual(['continue']);
    expect(t.continued).toEqual([{ 'content-type': 'application/json', authorization: 'Bearer fresh' }]);
  });

  it('falls back to the UI when the page has not sent the token yet', async () => {
    const t = await setup({ watch: true, designed: tokenPlan });
    await t.store.save(t.keyFor(), newArrangeFile(origin, instruction, tokenPlan, 0));
    uiRunCreatesWithToken(t, 'Bearer tok-1');

    await expect(t.arrange(instruction, withName('Ada'))).resolves.toBe(actResult);

    expect(t.sent).toEqual([]);
    expect((await t.store.load(t.keyFor()))?.lastFailure).toBe(
      'replay: step 1 needs the header "authorization", which the page has not sent yet',
    );
  });

  it('replays with a token it saw during the UI run of an earlier call in the same test', async () => {
    const t = await setup({ watch: true, designed: tokenPlan, send: () => ({ status: 201, text: '{"id":1}' }) });
    uiRunCreatesWithToken(t, 'Bearer tok-1');
    await t.arrange(instruction, withName('Ada'));

    await t.arrange(instruction, withName('Ada'));

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.sent[0]?.headers[marker]).toBe('authorization');
  });

  it('does not take a token sent to another origin', async () => {
    const t = await setup({ watch: true, page: 'http://localhost:4000/' });
    await t.store.save(
      arrangeKey('http://localhost:4000', instruction, parseParams(withName('Ada').params).keyInput),
      newArrangeFile('http://localhost:4000', instruction, tokenPlan, 0),
    );
    await t.pageSends('GET', '/api/me', { headers: { authorization: 'Bearer other' } });

    await t.arrange(instruction, withName('Ada'));

    expect(t.sent).toEqual([]);
    expect(t.agent.act).toHaveBeenCalledTimes(1);
  });
});

describe('the key', () => {
  it('is shared by two unique values and told apart from a plain one', () => {
    expect(keyOf(withName('a').params)).toBe(keyOf(withName('b').params));
    expect(keyOf(withName('a').params)).not.toBe(keyOf({ name: 'a' }));
  });
});
