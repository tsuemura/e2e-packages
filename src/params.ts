import type { AgentParam, AgentParams } from 'e2e';

/** `unique()` values by JSON Pointer (RFC 6901) in the params. */
export type Slots = ReadonlyMap<string, string>;

export type ParsedParams = {
  /** The params with each marked leaf replaced by a fixed marker; hashed into the key. */
  keyInput: unknown;
  slots: Slots;
};

// Why the registered symbols and not an import: e2e exposes `unique` but no
// `isUnique`, and `Symbol.for` is how e2e itself shares its brands across copies.
const uniqueBrand = Symbol.for('e2e.unique');
const secretBrand = Symbol.for('e2e.secret');

function isBranded(value: unknown, brand: symbol): boolean {
  return typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[brand] === true;
}

function pointerOf(parent: string, key: string | number): string {
  return `${parent}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;
}

/**
 * The `unique()` values by the name a plan's `{{param:<name>}}` uses: the
 * JSON Pointer without its leading slash, so `/name` is `name` and
 * `/address/city` is `address/city`.
 */
export function paramValues(slots: Slots): Record<string, string> {
  return Object.fromEntries([...slots].map(([pointer, value]) => [pointer.slice(1), value]));
}

/**
 * The one place `params` is read. A `unique()` value becomes a slot and a
 * marker, so the key does not depend on it. A `Secret` contributes its name
 * and purpose, as e2e's own cache key does, and its value is never read.
 */
export function parseParams(params: AgentParams | undefined): ParsedParams {
  const slots = new Map<string, string>();
  const walk = (value: AgentParam | undefined, pointer: string): unknown => {
    if (isBranded(value, secretBrand)) {
      const { name, purpose } = value as unknown as { name: string; purpose: string };
      return { $arrange: 'secret', name, purpose };
    }
    if (isBranded(value, uniqueBrand)) {
      slots.set(pointer, (value as unknown as { value: string }).value);
      return { $arrange: 'unique' };
    }
    if (Array.isArray(value)) return value.map((entry, index) => walk(entry, pointerOf(pointer, index)));
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, walk(entry as AgentParam, pointerOf(pointer, key))]),
      );
    }
    return value;
  };
  return { keyInput: walk(params, ''), slots };
}
