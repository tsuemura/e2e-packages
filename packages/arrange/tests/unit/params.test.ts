import { secrets, unique } from 'e2e';
import { describe, expect, it } from 'vitest';
import { paramValues, parseParams } from '../../src/params.ts';
import { arrangeKey } from '../../src/store.ts';

const origin = 'http://localhost:3000';
const keyOf = (params: Parameters<typeof parseParams>[0]) => arrangeKey(origin, 'seed', parseParams(params).keyInput);

describe('parseParams', () => {
  it('finds unique values by JSON Pointer, in objects and arrays', () => {
    const { slots } = parseParams({
      name: unique('Ada 1'),
      'a/b~c': unique('x'),
      user: { email: unique('ada@example.com') },
      list: ['plain', unique('second')],
    });
    expect([...slots]).toEqual([
      ['/name', 'Ada 1'],
      ['/a~1b~0c', 'x'],
      ['/user/email', 'ada@example.com'],
      ['/list/1', 'second'],
    ]);
  });

  it('finds no slot in plain params', () => {
    expect(parseParams({ plan: 'pro', count: 2, flag: true, none: null }).slots.size).toBe(0);
    expect(parseParams(undefined).slots.size).toBe(0);
  });
});

describe('the key with unique params', () => {
  it('ignores the unique value', () => {
    expect(keyOf({ name: unique('Ada 1') })).toBe(keyOf({ name: unique('Ada 2') }));
  });

  it('depends on where the slots are', () => {
    expect(keyOf({ name: unique('v') })).not.toBe(keyOf({ title: unique('v') }));
    expect(keyOf({ name: unique('v') })).not.toBe(keyOf({ name: 'v' }));
    expect(keyOf({ user: { name: unique('v') } })).not.toBe(keyOf({ name: unique('v') }));
  });

  it('still depends on plain params', () => {
    expect(keyOf({ name: unique('v'), plan: 'pro' })).not.toBe(keyOf({ name: unique('v'), plan: 'free' }));
  });

  it('does not depend on the order of object keys', () => {
    expect(keyOf({ a: 1, b: { c: 2, d: unique('v') } })).toBe(keyOf({ b: { d: unique('w'), c: 2 }, a: 1 }));
  });

  it('keeps array order', () => {
    expect(keyOf({ list: ['a', 'b'] })).not.toBe(keyOf({ list: ['b', 'a'] }));
  });
});

const secret = (name: string) => secrets.get(name);

describe('a secret in the key', () => {
  it('is part of the key by name and never by value', () => {
    expect(keyOf({ token: secret('a') })).toBe(keyOf({ token: secret('a') }));
    expect(keyOf({ token: secret('a') })).not.toBe(keyOf({ token: secret('b') }));
    expect(keyOf({ token: secret('a') })).not.toBe(keyOf({ token: 'a' }));
    expect(JSON.stringify(parseParams({ token: secret('a') }).keyInput)).not.toContain('plaintext');
  });
});

describe('paramValues', () => {
  it('names a value by its pointer without the leading slash', () => {
    const { slots } = parseParams({ name: unique('Ada'), address: { city: unique('Oslo') }, plan: 'pro' });
    expect(paramValues(slots)).toEqual({ name: 'Ada', 'address/city': 'Oslo' });
  });
});
