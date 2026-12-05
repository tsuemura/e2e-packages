import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unique, type ActResult, type Agent } from 'e2e';
import { describe, expect, it, vi } from 'vitest';
import type { ArrangeBrowser, InterceptedRoute } from '../../src/browser.ts';
import { createArrange, type ArrangeMode } from '../../src/index.ts';
import { parseParams } from '../../src/params.ts';
import { newRecording, recordingKey, recordingStore } from '../../src/recording.ts';

const origin = 'http://localhost:3000';
const actResult = { summary: 'ui', modelCalls: 1, actions: 2 } as unknown as ActResult;
const post = {
  method: 'POST',
  url: `${origin}/api/items`,
  headers: { 'content-type': 'application/json' },
  body: '{"name":"a"}',
  status: 201,
};

type Handler = (route: InterceptedRoute) => void | Promise<void>;

/** A browser whose page sits at `page`, answers replayed requests from `statuses`, and lets a test make the page send requests. */
function fakeBrowser(page: string, scripted: (number | Error)[] = []) {
  const statuses = [...scripted];
  let handler: Handler | undefined;
  const sent: unknown[] = [];
  const navigations: string[] = [];
  const browser: ArrangeBrowser = {
    url: async () => page,
    goto: async (url) => {
      navigations.push(`goto ${url}`);
    },
    reload: async () => {
      navigations.push('reload');
    },
    evaluate: (async (_fn: unknown, arg: unknown) => {
      sent.push(arg);
      const next = statuses.shift() ?? 200;
      if (next instanceof Error) throw next;
      return next;
    }) as ArrangeBrowser['evaluate'],
    route: async (_pattern, routeHandler) => {
      handler = routeHandler;
    },
    unroute: async () => {
      handler = undefined;
    },
  };
  /** The page makes a request; resolves with what the route did to it. */
  async function pageSends(method: string, status = 200, headers: Record<string, string> = {}, postData?: string) {
    const decisions: string[] = [];
    const route: InterceptedRoute = {
      request: { url: `${origin}/api/items`, method, headers, ...(postData !== undefined && { postData }) },
      fetch: async () => ({ status, headers: {}, body: async () => new Uint8Array() }),
      fulfill: async () => {
        decisions.push('fulfill');
      },
      continue: async () => {
        decisions.push('continue');
      },
      fallback: async () => {
        decisions.push('fallback');
      },
    };
    if (!handler) throw new Error('no route is registered');
    await handler(route);
    return decisions;
  }
  return { browser, sent, navigations, pageSends, isRouting: () => handler !== undefined };
}

async function setup(options: { mode?: ArrangeMode; page?: string; statuses?: (number | Error)[]; noBrowser?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'arrange-flow-'));
  const fake = fakeBrowser(options.page ?? `${origin}/`, options.statuses);
  const agent = { act: vi.fn(async () => actResult) } as unknown as Agent & { act: ReturnType<typeof vi.fn> };
  const steps: string[] = [];
  const step: Parameters<typeof createArrange>[0]['step'] = async (title, body) => {
    steps.push(title);
    return body();
  };
  const arrange = createArrange({
    agent,
    browser: options.noBrowser ? undefined : fake.browser,
    step,
    options: { dir, mode: options.mode ?? 'read-write' },
  });
  const store = recordingStore(dir);
  const key = recordingKey(origin, 'seed', undefined);
  const files = () => readdir(dir).catch(() => []);
  return { arrange, agent, steps, store, key, files, ...fake };
}

describe('arrange without a recording', () => {
  it('runs act and saves the state-changing requests the page made', async () => {
    const t = await setup();
    t.agent.act.mockImplementation(async () => {
      expect(await t.pageSends('POST', 201, { cookie: 'sid=1', 'content-type': 'application/json' }, '{"name":"a"}')).toEqual(['fulfill']);
      expect(await t.pageSends('GET')).toEqual(['fallback']);
      return actResult;
    });

    await expect(t.arrange('seed')).resolves.toBe(actResult);

    expect(await t.store.load(t.key, [])).toEqual(
      newRecording(origin, 'seed', [{ ...post, headers: { 'content-type': 'application/json' } }], `${origin}/`),
    );
    expect(t.isRouting()).toBe(false);
  });

  it('saves nothing when the page made no state-changing request', async () => {
    const t = await setup();
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('GET');
      return actResult;
    });

    await t.arrange('seed');

    expect(await t.files()).toEqual([]);
  });

  it('saves nothing and rethrows the same error when act rejects', async () => {
    const t = await setup();
    const failure = new Error('step failed');
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('POST', 201, {}, '{}');
      throw failure;
    });

    await expect(t.arrange('seed')).rejects.toBe(failure);

    expect(await t.files()).toEqual([]);
    expect(t.isRouting()).toBe(false);
  });

  it('passes the act options through', async () => {
    const t = await setup();
    const options = { maxSteps: 3 };
    await t.arrange('seed', options);
    expect(t.agent.act).toHaveBeenCalledWith('seed', options);
  });
});

describe('arrange with a recording', () => {
  const recorded = newRecording(origin, 'seed', [post, { ...post, url: `${origin}/api/other`, status: 200 }], `${origin}/items`);

  it('replays every request in order, opens the end page, and never calls act', async () => {
    const t = await setup({ statuses: [201, 200] });
    await t.store.save(t.key, recorded);

    const result = await t.arrange('seed');

    expect(t.agent.act).not.toHaveBeenCalled();
    expect(t.sent).toEqual([
      { method: 'POST', url: post.url, headers: post.headers, body: post.body },
      { method: 'POST', url: `${origin}/api/other`, headers: post.headers, body: post.body },
    ]);
    expect(t.navigations).toEqual([`goto ${origin}/items`]);
    expect(result).toMatchObject({ modelCalls: 0, actions: 0 });
    expect(result.summary).toContain('network');
    expect(t.steps).toEqual(['arrange (network replay): seed']);
  });

  it('reloads when the page is already at the end page', async () => {
    const t = await setup({ page: `${origin}/items`, statuses: [201, 200] });
    await t.store.save(t.key, recorded);

    await t.arrange('seed');

    expect(t.navigations).toEqual(['reload']);
  });

  it('counts a manual redirect as the recorded 3xx', async () => {
    const t = await setup({ statuses: [0] });
    await t.store.save(t.key, newRecording(origin, 'seed', [{ ...post, status: 302 }], `${origin}/`));

    await t.arrange('seed');

    expect(t.agent.act).not.toHaveBeenCalled();
  });

  it.each([
    ['a different status', [201, 500]],
    ['a thrown fetch', [new Error('offline')]],
  ])('falls back to the UI on %s and stops at the first failure', async (_name, statuses) => {
    const t = await setup({ statuses });
    await t.store.save(t.key, recorded);

    await expect(t.arrange('seed')).resolves.toBe(actResult);

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.sent).toHaveLength(statuses.length);
    expect(t.navigations).toEqual([]);
  });

  it('replaces a stale recording with the one the UI path made', async () => {
    const t = await setup({ statuses: [500] });
    await t.store.save(t.key, recorded);
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('POST', 202, {}, '{}');
      return actResult;
    });

    await t.arrange('seed');

    expect((await t.store.load(t.key, []))?.requests.map((request) => request.status)).toEqual([202]);
  });

  it('deletes a stale recording when the UI path made no request', async () => {
    const t = await setup({ statuses: [500] });
    await t.store.save(t.key, recorded);

    await t.arrange('seed');

    expect(await t.files()).toEqual([]);
  });

  it('does not use a recording made for another origin', async () => {
    const t = await setup({ page: 'http://localhost:4000/' });
    await t.store.save(t.key, recorded);

    await t.arrange('seed');

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.sent).toEqual([]);
  });
});

describe('modes and passthrough', () => {
  const recorded = newRecording(origin, 'seed', [post], `${origin}/`);

  it('read-only replays but never writes', async () => {
    const t = await setup({ mode: 'read-only', statuses: [201] });
    await t.store.save(t.key, recorded);
    await t.arrange('seed');
    expect(t.agent.act).not.toHaveBeenCalled();
  });

  it('read-only neither records nor deletes when replay fails', async () => {
    const t = await setup({ mode: 'read-only', statuses: [500] });
    await t.store.save(t.key, recorded);
    t.agent.act.mockImplementation(async () => {
      expect(t.isRouting()).toBe(false);
      return actResult;
    });

    await t.arrange('seed');

    expect(await t.store.load(t.key, [])).toEqual(recorded);
  });

  it('read-only saves nothing on a miss', async () => {
    const t = await setup({ mode: 'read-only' });
    await t.arrange('seed');
    expect(await t.files()).toEqual([]);
  });

  it('off calls act and touches neither the store nor the browser', async () => {
    const t = await setup({ mode: 'off', statuses: [201] });
    await t.store.save(t.key, recorded);

    await expect(t.arrange('seed')).resolves.toBe(actResult);

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.sent).toEqual([]);
    expect(await t.store.load(t.key, [])).toEqual(recorded);
  });

  it('calls act when there is no browser', async () => {
    const t = await setup({ noBrowser: true });
    await expect(t.arrange('seed', { maxSteps: 1 })).resolves.toBe(actResult);
    expect(t.agent.act).toHaveBeenCalledWith('seed', { maxSteps: 1 });
    expect(await t.files()).toEqual([]);
  });

  it('calls act and writes nothing when the page has no http origin yet', async () => {
    const t = await setup({ page: 'about:blank' });
    await t.arrange('seed');
    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.isRouting()).toBe(false);
    expect(await t.files()).toEqual([]);
  });
});

const bodyFor = (name: string) => JSON.stringify({ name });
const paramsFor = (name: string) => ({ params: { name: unique(name) } });
const keyOf = (name: string) => recordingKey(origin, 'seed', parseParams(paramsFor(name).params).keyInput);

describe('arrange with unique params', () => {
  const first = 'Ada "L" a+b@x y';
  const second = 'Bob "M" c+d@z w';

  it('records once and replays the next run with its own value', async () => {
    const t = await setup({ statuses: [201] });
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('POST', 201, { 'content-type': 'application/json' }, bodyFor(first));
      return actResult;
    });

    await t.arrange('seed', paramsFor(first));
    const saved = await t.store.load(keyOf(first), ['/name']);
    expect(JSON.stringify(saved)).not.toContain('Ada');
    expect(await t.files()).toHaveLength(1);

    await t.arrange('seed', paramsFor(second));

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.sent).toEqual([{ method: 'POST', url: post.url, headers: post.headers, body: bodyFor(second) }]);
  });

  it('shares one key across values', () => {
    expect(keyOf(first)).toBe(keyOf(second));
  });

  it.each([
    ['a value no request carries', 'unrelated body', first],
    ['a value shorter than 4 characters', '{"name":"abc"}', 'abc'],
  ])('saves nothing for %s', async (_name, body, value) => {
    const t = await setup();
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('POST', 201, {}, body);
      return actResult;
    });

    await expect(t.arrange('seed', paramsFor(value))).resolves.toBe(actResult);

    expect(await t.files()).toEqual([]);
  });

  it('removes a stale recording when the new run cannot be templated', async () => {
    const t = await setup({ statuses: [500] });
    const stale = newRecording(origin, 'seed', [{ ...post, body: '{"name":"{{param:/name}}"}' }], `${origin}/`, ['/name']);
    await t.store.save(keyOf(first), stale);
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('POST', 201, {}, 'unrelated body');
      return actResult;
    });

    await t.arrange('seed', paramsFor(first));

    expect(await t.files()).toEqual([]);
  });

  it('does not replay a recording whose slots differ from the call', async () => {
    const t = await setup();
    await t.store.save(keyOf(first), newRecording(origin, 'seed', [post], `${origin}/`, ['/other']));

    await t.arrange('seed', paramsFor(first));

    expect(t.agent.act).toHaveBeenCalledTimes(1);
    expect(t.sent).toEqual([]);
  });

  it('still replays a recording made without slots', async () => {
    const t = await setup({ statuses: [201] });
    await t.store.save(t.key, newRecording(origin, 'seed', [post], `${origin}/`));

    await t.arrange('seed');

    expect(t.agent.act).not.toHaveBeenCalled();
    expect(t.sent).toHaveLength(1);
  });

  it('replays a recording made with a plain value as that same value', async () => {
    const t = await setup({ statuses: [201] });
    t.agent.act.mockImplementation(async () => {
      await t.pageSends('POST', 201, {}, bodyFor(first));
      return actResult;
    });
    await t.arrange('seed', { params: { name: first } });

    await t.arrange('seed', { params: { name: first } });

    expect(t.sent).toEqual([expect.objectContaining({ body: bodyFor(first) })]);
  });
});
