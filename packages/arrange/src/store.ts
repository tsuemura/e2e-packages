import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parsePlan, type Plan } from './plan.ts';

/** What one key stores: the designed plan, and how many designs or replays failed since the last good one. */
export type ArrangeFile = {
  version: 3;
  instruction: string;
  origin: string;
  /** `null` until a design passed the check, and again once a replay of it failed. */
  plan: Plan | null;
  failures: number;
  /** Why the last replay or design failed, cut short. Absent once a replay reaches its goal. */
  lastFailure?: string;
};

const version = 3;

/** Designing for a key stops at this many failures in a row. Deleting the file starts over. */
export const maxFailures = 2;

/** JSON with object keys sorted, so key order in `params` does not matter. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const fields = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * No test identity on purpose: the same precondition in two tests shares one
 * file. `app` is the `identity` option, else the page's origin. `keyInput` is
 * `parseParams(params).keyInput`.
 */
export function arrangeKey(app: string, instruction: string, keyInput: unknown): string {
  const input = canonicalJson([version, app, instruction, keyInput ?? null]);
  return createHash('sha256').update(input).digest('hex');
}

const maxReasonLength = 300;

/** A reason as `lastFailure` stores it: one line of at most about 300 characters. */
export function cutReason(reason: string): string {
  const line = reason.replace(/\s+/g, ' ').trim();
  return line.length > maxReasonLength ? `${line.slice(0, maxReasonLength)}...` : line;
}

export function newArrangeFile(
  origin: string,
  instruction: string,
  plan: Plan | null,
  failures: number,
  lastFailure?: string,
): ArrangeFile {
  return { version, instruction, origin, plan, failures, ...(lastFailure && { lastFailure: cutReason(lastFailure) }) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The one place a file's content becomes an `ArrangeFile`; anything unexpected is a miss. */
export function parseArrangeFile(value: unknown): ArrangeFile | undefined {
  if (!isRecord(value) || value.version !== version) return undefined;
  const { instruction, origin, plan, failures, lastFailure } = value;
  const reason = typeof lastFailure === 'string' ? lastFailure : undefined;
  if (typeof instruction !== 'string' || typeof origin !== 'string') return undefined;
  if (typeof failures !== 'number' || !Number.isInteger(failures) || failures < 0) return undefined;
  if (plan === null) return newArrangeFile(origin, instruction, null, failures, reason);
  try {
    return newArrangeFile(origin, instruction, parsePlan(plan), failures, reason);
  } catch {
    return undefined;
  }
}

/** A lock this old is from a run that crashed. */
export const staleLockMs = 10 * 60 * 1000;

/** One JSON file per key under `dir`. */
export function arrangeStore(dir: string) {
  const fileOf = (key: string) => join(dir, `${key}.json`);
  const lockOf = (key: string) => join(dir, `${key}.lock`);
  return {
    /** Takes the key's lock, or returns `undefined` when another run holds it. Call the result to release it. */
    async lock(key: string): Promise<(() => Promise<void>) | undefined> {
      await mkdir(dir, { recursive: true });
      for (const attempt of [0, 1]) {
        try {
          await writeFile(lockOf(key), '', { flag: 'wx' });
          return () => rm(lockOf(key), { force: true });
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return undefined;
        }
        const age = await stat(lockOf(key)).then(
          (info) => Date.now() - info.mtimeMs,
          () => 0,
        );
        if (attempt === 1 || age < staleLockMs) return undefined;
        await rm(lockOf(key), { force: true });
      }
      return undefined;
    },
    async load(key: string): Promise<ArrangeFile | undefined> {
      let text: string;
      try {
        text = await readFile(fileOf(key), 'utf8');
      } catch {
        return undefined;
      }
      try {
        return parseArrangeFile(JSON.parse(text));
      } catch {
        return undefined;
      }
    },
    async save(key: string, file: ArrangeFile): Promise<void> {
      await mkdir(dir, { recursive: true });
      // Why: rename is atomic, so a parallel worker never reads half a file.
      const temporary = `${fileOf(key)}.${randomUUID()}.tmp`;
      await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`);
      await rename(temporary, fileOf(key));
    },
  };
}

export type ArrangeStore = ReturnType<typeof arrangeStore>;
