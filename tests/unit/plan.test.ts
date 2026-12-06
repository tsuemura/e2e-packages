import { describe, expect, it } from 'vitest';
import {
  capturePointer,
  fillBody,
  fillText,
  fillUrl,
  missingFromGoal,
  parsePlan,
  parsePlanAnswer,
  type PlanStep,
  type Vars,
} from '../../src/plan.ts';

const step = { method: 'POST', url: '/api/items', expectStatus: 201 };
const valid = { steps: [step], open: '/items', goal: { url: '/items', texts: ['Items'] } };

describe('parsePlan', () => {
  it('accepts a plan and upper-cases the method', () => {
    const plan = parsePlan({
      ...valid,
      steps: [
        {
          method: 'post',
          url: '/api/items/{{param:id}}',
          headers: { 'content-type': 'application/json' },
          body: { name: '{{param:name}}' },
          expectStatus: 201,
          capture: { id: '/id' },
        },
      ],
    });
    expect(plan.steps[0]).toMatchObject({ method: 'POST', capture: { id: '/id' } });
  });

  it('keeps the names of live headers, lower-cased', () => {
    const plan = parsePlan({ ...valid, steps: [{ ...step, liveHeaders: ['Authorization', 'X-CSRF-Token'] }] });
    expect(plan.steps[0]).toMatchObject({ liveHeaders: ['authorization', 'x-csrf-token'] });
  });

  it.each([
    ['a non-object', 'plan'],
    ['no steps', { ...valid, steps: [] }],
    ['a step that is not an object', { ...valid, steps: ['x'] }],
    ['an unknown method', { ...valid, steps: [{ ...step, method: 'TRACE' }] }],
    ['a status that is not an HTTP status', { ...valid, steps: [{ ...step, expectStatus: 20 }] }],
    ['a fractional status', { ...valid, steps: [{ ...step, expectStatus: 201.5 }] }],
    ['an absolute step url', { ...valid, steps: [{ ...step, url: 'https://evil.example/api' }] }],
    ['a protocol-relative step url', { ...valid, steps: [{ ...step, url: '//evil.example/api' }] }],
    ['a relative step url', { ...valid, steps: [{ ...step, url: 'api/items' }] }],
    ['a step url that opens with a placeholder', { ...valid, steps: [{ ...step, url: '{{param:u}}/x' }] }],
    ['an absolute open', { ...valid, open: 'http://evil.example/' }],
    ['an absolute goal url', { ...valid, goal: { url: 'http://evil.example/', texts: ['x'] } }],
    ['no goal texts', { ...valid, goal: { url: '/items', texts: [] } }],
    ['an empty goal text', { ...valid, goal: { url: '/items', texts: [''] } }],
    ['a header that is not a string', { ...valid, steps: [{ ...step, headers: { a: 1 } }] }],
    ['a credential header', { ...valid, steps: [{ ...step, headers: { authorization: 'Bearer x' } }] }],
    ['a live header that is no credential', { ...valid, steps: [{ ...step, liveHeaders: ['content-type'] }] }],
    ['a cookie as a live header', { ...valid, steps: [{ ...step, liveHeaders: ['cookie'] }] }],
    ['live headers that are not a list', { ...valid, steps: [{ ...step, liveHeaders: 'authorization' }] }],
    ['a capture without a pointer', { ...valid, steps: [{ ...step, capture: { id: 'id' } }] }],
    ['a body that is not JSON', { ...valid, steps: [{ ...step, body: () => 1 }] }],
    ['an operation without a name', { ...valid, steps: [{ operation: '' }] }],
    ['a step that is both a request and an operation', { ...valid, steps: [{ ...step, operation: 'seed' }] }],
    ['an operation input that is not JSON', { ...valid, steps: [{ operation: 'seed', input: () => 1 }] }],
    ['an operation capture without a pointer', { ...valid, steps: [{ operation: 'seed', capture: { id: 'id' } }] }],
  ])('rejects %s', (_name, value) => {
    expect(() => parsePlan(value)).toThrow();
  });
});

describe('parsePlan with an operation step', () => {
  it('keeps the name, the input, and the capture, next to a request', () => {
    const seed = { operation: 'seedItem', input: { name: '{{param:name}}' }, capture: { id: '/id' } };
    expect(parsePlan({ ...valid, steps: [seed, step] }).steps).toEqual([seed, step]);
  });
});

describe('parsePlanAnswer', () => {
  it('reads the object from the first { to the last }, whatever surrounds it', () => {
    const answer = `Here is the plan:\n\`\`\`json\n${JSON.stringify(valid)}\n\`\`\`\nDone.`;
    expect(parsePlanAnswer(answer).open).toBe('/items');
  });

  it.each([['no braces', 'I cannot do that'], ['broken JSON', '{"steps": [}'], ['JSON that is no plan', '{"a":1}']])(
    'throws on %s',
    (_name, answer) => {
      expect(() => parsePlanAnswer(answer)).toThrow();
    },
  );
});

const vars: Vars = { param: { name: 'Ada & "Bob"' }, capture: { id: '7' } };

describe('filling', () => {
  it('fills a URL with percent-encoded values', () => {
    expect(fillUrl('/items/{{capture:id}}?q={{param:name}}', vars)).toBe(
      `/items/7?q=${encodeURIComponent('Ada & "Bob"')}`,
    );
  });

  it('serializes a JSON body after filling, so quotes need no escaping', () => {
    const body = fillBody({ ...step, body: { name: '{{param:name}}', tags: ['{{capture:id}}', 1], nested: { ok: true } } }, vars);
    expect(JSON.parse(body ?? '')).toEqual({ name: 'Ada & "Bob"', tags: ['7', 1], nested: { ok: true } });
  });

  it('sends a string body as is after filling', () => {
    const plain: PlanStep = { ...step, headers: { 'content-type': 'text/plain' }, body: 'hello {{param:name}}' };
    expect(fillBody(plain, vars)).toBe('hello Ada & "Bob"');
  });

  it('percent-encodes a string body with a form content type, whatever the header case', () => {
    const form: PlanStep = {
      ...step,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body: 'name={{param:name}}&id={{capture:id}}',
    };
    expect(fillBody(form, vars)).toBe(`name=${encodeURIComponent('Ada & "Bob"')}&id=7`);
  });

  it('has no body for a missing or null one', () => {
    expect(fillBody(step, vars)).toBeNull();
    expect(fillBody({ ...step, body: null }, vars)).toBeNull();
  });

  it('throws for a name nothing defines', () => {
    expect(() => fillText('{{param:nobody}}', vars)).toThrow(/nobody/);
    expect(() => fillText('{{capture:later}}', vars)).toThrow(/later/);
  });
});

describe('capturePointer', () => {
  const document = { id: 7, ok: true, tags: ['a', 'b'], 'a/b': { 'c~d': 'x' }, nothing: null, nested: { n: 1 } };

  it.each([
    ['/id', '7'],
    ['/ok', 'true'],
    ['/tags/1', 'b'],
    ['/a~1b/c~0d', 'x'],
  ])('reads %s', (pointer, expected) => {
    expect(capturePointer(document, pointer)).toBe(expected);
  });

  it.each([['/missing'], ['/tags/9'], ['/nothing'], ['/nested'], ['/id/deeper']])('does not read %s', (pointer) => {
    expect(capturePointer(document, pointer)).toBeUndefined();
  });
});

describe('missingFromGoal', () => {
  const goal = { url: '/ticket/{{capture:id}}', texts: ['Your ticket', 'Patient {{param:name}}'] };
  const shown = { path: '/ticket/7', text: 'Your ticket\nPatient Ada & "Bob"\nNeurology' };

  it('is satisfied when the path equals the filled url and every filled text is on the page', () => {
    expect(missingFromGoal(goal, vars, shown)).toBeUndefined();
  });

  it('names a wrong path', () => {
    expect(missingFromGoal(goal, vars, { ...shown, path: '/ticket/8' })).toContain('/ticket/8');
  });

  it('names the first missing text', () => {
    expect(missingFromGoal(goal, vars, { ...shown, text: 'Your ticket' })).toContain('Patient Ada');
  });
});
