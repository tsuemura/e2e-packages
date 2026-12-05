import type { ActResult, Agent } from 'e2e';
import { describe, expect, it, vi } from 'vitest';
import { addArrange } from '../../src/index.ts';

const actResult = { status: 'passed', summary: 'done' } as unknown as ActResult;

function fakeAgent() {
  return {
    act: vi.fn(async () => actResult),
    assert: vi.fn(async () => {}),
    waitFor: vi.fn(async () => {}),
    extract: vi.fn(async () => ({ title: 'x' })),
  } satisfies Agent;
}

describe('addArrange', () => {
  it('calls act with the same arguments and resolves with its result', async () => {
    const agent = fakeAgent();
    const options = { maxSteps: 3 };

    const result = await addArrange(agent).arrange('log in', options);

    expect(agent.act).toHaveBeenCalledTimes(1);
    expect(agent.act).toHaveBeenCalledWith('log in', options);
    expect(result).toBe(actResult);
  });

  it('passes no options when the caller gave none', async () => {
    const agent = fakeAgent();

    await addArrange(agent).arrange('log in');

    expect(agent.act).toHaveBeenCalledWith('log in', undefined);
  });

  it('rejects with the error act rejects with', async () => {
    const agent = fakeAgent();
    const failure = new Error('step failed');
    agent.act.mockRejectedValueOnce(failure);

    await expect(addArrange(agent).arrange('log in')).rejects.toBe(failure);
  });

  it('keeps act, assert, waitFor, and extract reaching the original agent', async () => {
    const agent = fakeAgent();
    const wrapped = addArrange(agent);
    const schema = {} as never;

    await expect(wrapped.act('click', { maxSteps: 1 })).resolves.toBe(actResult);
    await wrapped.assert('it is shown');
    await wrapped.waitFor('it is ready');
    await expect(wrapped.extract('read title', { schema })).resolves.toEqual({ title: 'x' });

    expect(agent.act).toHaveBeenCalledWith('click', { maxSteps: 1 });
    expect(agent.assert).toHaveBeenCalledWith('it is shown');
    expect(agent.waitFor).toHaveBeenCalledWith('it is ready');
    expect(agent.extract).toHaveBeenCalledWith('read title', { schema });
  });
});
