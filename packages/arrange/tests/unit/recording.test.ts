import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newRecording, recordableHeaders, recordingKey, recordingStore } from '../../src/recording.ts';

const origin = 'http://localhost:3000';

describe('recordingKey', () => {
  it('is the same for the same input', () => {
    expect(recordingKey(origin, 'seed', { a: 1 })).toBe(recordingKey(origin, 'seed', { a: 1 }));
  });

  it('changes with the origin, the instruction, and the params', () => {
    const base = recordingKey(origin, 'seed', { a: 1 });
    expect(recordingKey('http://localhost:3001', 'seed', { a: 1 })).not.toBe(base);
    expect(recordingKey(origin, 'seed two', { a: 1 })).not.toBe(base);
    expect(recordingKey(origin, 'seed', { a: 2 })).not.toBe(base);
  });

  it('treats missing params and null params alike', () => {
    expect(recordingKey(origin, 'seed', undefined)).toBe(recordingKey(origin, 'seed', null));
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

describe('recordingStore', () => {
  const recording = newRecording(
    origin,
    'seed',
    [{ method: 'POST', url: `${origin}/api/items`, headers: { 'content-type': 'application/json' }, body: '{}', status: 201 }],
    `${origin}/`,
  );

  async function freshStore() {
    const dir = await mkdtemp(join(tmpdir(), 'arrange-store-'));
    return { dir, store: recordingStore(join(dir, 'nested')) };
  }

  it('loads what it saved', async () => {
    const { store } = await freshStore();
    await store.save('k', recording);
    expect(await store.load('k')).toEqual(recording);
  });

  it('misses on an absent file', async () => {
    const { store } = await freshStore();
    expect(await store.load('absent')).toBeUndefined();
  });

  it.each([
    ['not json', 'nope'],
    ['another version', JSON.stringify({ ...recording, version: 2 })],
    ['a missing field', JSON.stringify({ ...recording, endUrl: undefined })],
    ['a request with a non-string header', JSON.stringify({ ...recording, requests: [{ ...recording.requests[0], headers: { a: 1 } }] })],
    ['a request with a fractional status', JSON.stringify({ ...recording, requests: [{ ...recording.requests[0], status: 1.5 }] })],
  ])('misses on %s', async (_name, content) => {
    const { dir, store } = await freshStore();
    await store.save('k', recording);
    await writeFile(join(dir, 'nested', 'k.json'), content);
    expect(await store.load('k')).toBeUndefined();
  });

  it('removes a recording and leaves no temporary file behind', async () => {
    const { dir, store } = await freshStore();
    await store.save('k', recording);
    expect(await readdir(join(dir, 'nested'))).toEqual(['k.json']);
    await store.remove('k');
    expect(await store.load('k')).toBeUndefined();
    await expect(store.remove('k')).resolves.toBeUndefined();
  });

  it('writes pretty-printed JSON', async () => {
    const { dir, store } = await freshStore();
    await store.save('k', recording);
    expect(await readFile(join(dir, 'nested', 'k.json'), 'utf8')).toContain('\n  "version": 1');
  });
});
