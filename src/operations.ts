import type { JsonValue } from './plan.ts';

/**
 * A way to create test data other than a request from the page: a seed
 * script, a query, a factory. You write it; a designed plan may call it by
 * name with an input the designer filled in.
 */
export interface Operation {
  /** What it does and when to prefer it. The designer reads this. */
  description: string;
  /** An example or description of the input `run` takes. The designer reads this as is. */
  input?: JsonValue;
  /**
   * Runs in the test process, not in the page, so the browser's cookies do not
   * apply: whose data it creates must come from `input`. A plan can capture
   * from the value it resolves with. A throw fails the replay, and `arrange`
   * falls back to the UI. Validate `input` here: a model wrote it.
   */
  run(input: JsonValue): unknown;
}

export type Operations = Readonly<Record<string, Operation>>;

export function findOperation(operations: Operations, name: string): Operation | undefined {
  return Object.hasOwn(operations, name) ? operations[name] : undefined;
}
