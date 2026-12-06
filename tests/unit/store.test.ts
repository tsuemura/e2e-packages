import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { recordableHeaders } from '../../src/headers.ts';
import type { Plan } from '../../src/plan.ts';
import { arrangeKey, arrangeStore, newArrangeFile } from '../../src/store.ts';

const origin = 'http://localhost:3000';

describe('arrangeKey', () => {
  it('is the same for the same input', () => {
    expect(arrangeKey(origin, 'seed', { a: 1 })).toBe(arrangeKey(origin, 'seed', { a: 1 }));
  });

  it('does not depend on the order of keys in params', () => {
    expect(arrangeKey(origin, 'seed', { a: 1, b: 2 })).toBe(arrangeKey(origin, 'seed', { b: 2, a: 1 }));
  });

  it('changes with the origin, the instruction, and the params', () => {
    const base = arrangeKey(origin, 'seed', { a: 1 });
    expect(arrangeKey('http://localhost:3001', 'seed', { a: 1 })).not.toBe(base);
    expect(arrangeKey(origin, 'seed two', { a: 1 })).not.toBe(base);
    expect(arrangeKey(origin, 'seed', { a: 2 })).not.toBe(base);
  });

  it('treats missing params and null params alike', () => {
    expect(arrangeKey(origin, 'seed', undefined)).toBe(arrangeKey(origin, 'seed', null));
  });
});

describe('recordableHeaders', () => {
  it('drops credentials and headers a page cannot set, and keeps the rest lower-cased', () => {
    const kept = recordableHeaders({
      Cookie: 'sid=1',
      Authorization: 'Bearer x',
      'Content-Length': '2',
      Host: 'localhost',
      Connection: 'keep-alive',
      'sec-fetch-mode': 'cors',
      'X-Api-Key': 'k',
      'X-CSRF-Token': 't',
      'Content-Type': 'application/json',
      'X-Request-Source': 'tests',
    });
    expect(kept).toEqual({ 'content-type': 'application/json', 'x-request-source': 'tests' });
  });
});

const plan: Plan = {
  steps: [{ method: 'POST', url: '/api/items', body: { name: '{{param:name}}' }, expectStatus: 201 }],
  open: '/items',
  goal: { url: '/items', texts: ['{{param:name}}'] },
};

async function freshStore() {
  const dir = await mkdtemp(join(tmpdir(), 'arrange-store-'));
  return { dir, store: arrangeStore(join(dir, 'nested')) };
}

describe('arrangeStore', () => {
  it.each([
    ['a plan', newArrangeFile(origin, 'seed', plan, 0)],
    ['no plan and failures', newArrangeFile(origin, 'seed', null, 1)],
  ])('loads what it saved: %s', async (_name, file) => {
    const { store } = await freshStore();
    await store.save('k', file);
    expect(await store.load('k')).toEqual(file);
  });

  it('misses on an absent file', async () => {
    const { store } = await freshStore();
    expect(await store.load('absent')).toBeUndefined();
  });

  it.each([
    ['not json', 'nope'],
    ['another version', JSON.stringify({ ...newArrangeFile(origin, 'seed', plan, 0), version: 2 })],
    ['a missing field', JSON.stringify({ ...newArrangeFile(origin, 'seed', plan, 0), instruction: undefined })],
    ['a fractional failure count', JSON.stringify({ ...newArrangeFile(origin, 'seed', plan, 0), failures: 1.5 })],
    ['a plan that is not valid', JSON.stringify({ ...newArrangeFile(origin, 'seed', plan, 0), plan: { steps: [] } })],
  ])('misses on %s', async (_name, content) => {
    const { dir, store } = await freshStore();
    await store.save('k', newArrangeFile(origin, 'seed', plan, 0));
    await writeFile(join(dir, 'nested', 'k.json'), content);
    expect(await store.load('k')).toBeUndefined();
  });

  it('leaves no temporary file behind and writes pretty-printed JSON', async () => {
    const { dir, store } = await freshStore();
    await store.save('k', newArrangeFile(origin, 'seed', plan, 0));
    expect(await readdir(join(dir, 'nested'))).toEqual(['k.json']);
    expect(await readFile(join(dir, 'nested', 'k.json'), 'utf8')).toContain('\n  "version": 3');
  });
});
