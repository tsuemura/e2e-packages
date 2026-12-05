import { describe, expect, it } from 'vitest';
import { inconsistencyWithRun } from '../../src/check.ts';
import type { Plan } from '../../src/plan.ts';
import type { Exchange } from '../../src/record.ts';

const exchange = (overrides: Partial<Exchange>): Exchange => ({
  method: 'GET',
  path: '/',
  headers: {},
  status: 200,
  contentType: 'text/html',
  ...overrides,
});

// What a run of the kiosk looked like: one POST that answered a server-issued number.
const exchanges = [
  exchange({ path: '/' }),
  exchange({ method: 'POST', path: '/api/receptions', status: 201, contentType: 'application/json', responseBody: '{"number":3}' }),
  exchange({ path: '/ticket/3' }),
];
const end = { path: '/ticket/3', text: 'Your ticket\nReception number 3\nAda Lovelace' };
const params = { name: 'Ada Lovelace' };

const plan: Plan = {
  steps: [
    {
      method: 'POST',
      url: '/api/receptions',
      body: { name: '{{param:name}}' },
      expectStatus: 201,
      capture: { number: '/number' },
    },
  ],
  open: '/ticket/{{capture:number}}',
  goal: { url: '/ticket/{{capture:number}}', texts: ['Reception number {{capture:number}}', '{{param:name}}'] },
};

describe('inconsistencyWithRun', () => {
  it('accepts a plan that describes the run', () => {
    expect(inconsistencyWithRun(plan, params, exchanges, end)).toBeUndefined();
  });

  it('matches a step by the path after filling params and captures', () => {
    const byId: Plan = {
      ...plan,
      steps: [...plan.steps, { method: 'GET', url: '/ticket/{{capture:number}}', expectStatus: 200 }],
    };
    expect(inconsistencyWithRun(byId, params, exchanges, end)).toBeUndefined();
  });

  it('rejects a step no request of the run matches', () => {
    const wrong = { ...plan, steps: [{ ...plan.steps[0]!, url: '/api/other' }] };
    expect(inconsistencyWithRun(wrong, params, exchanges, end)).toMatch(/matches no request/);
  });

  it('rejects a step with the wrong method', () => {
    const wrong = { ...plan, steps: [{ ...plan.steps[0]!, method: 'PUT' }] };
    expect(inconsistencyWithRun(wrong, params, exchanges, end)).toMatch(/matches no request/);
  });

  it('rejects an expected status the run did not see', () => {
    const wrong = { ...plan, steps: [{ ...plan.steps[0]!, expectStatus: 200 }] };
    expect(inconsistencyWithRun(wrong, params, exchanges, end)).toMatch(/status 200/);
  });

  it('rejects a capture the recorded response lacks', () => {
    const wrong = { ...plan, steps: [{ ...plan.steps[0]!, capture: { number: '/id' } }] };
    expect(inconsistencyWithRun(wrong, params, exchanges, end)).toMatch(/\/id/);
  });

  it('uses each recorded exchange once', () => {
    const twice = { ...plan, steps: [plan.steps[0]!, plan.steps[0]!] };
    expect(inconsistencyWithRun(twice, params, exchanges, end)).toMatch(/matches no request/);
  });

  it('rejects a goal url other than the end path', () => {
    const wrong = { ...plan, goal: { ...plan.goal, url: '/ticket' } };
    expect(inconsistencyWithRun(wrong, params, exchanges, end)).toMatch(/\/ticket/);
  });

  it('rejects a goal text the end page lacks', () => {
    const wrong = { ...plan, goal: { ...plan.goal, texts: ['Neurology'] } };
    expect(inconsistencyWithRun(wrong, params, exchanges, end)).toMatch(/Neurology/);
  });

  it('rejects a placeholder naming a param the call does not have', () => {
    const wrong = { ...plan, goal: { ...plan.goal, texts: ['{{param:nobody}}'] } };
    expect(inconsistencyWithRun(wrong, params, exchanges, end)).toMatch(/nobody/);
  });
});
