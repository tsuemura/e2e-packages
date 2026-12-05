import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** One state-changing request the app made while the agent met a precondition. */
export type RecordedRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** As sent. A login body holds the password. */
  body?: string;
  /** The status the server answered with. */
  status: number;
};

export type Recording = {
  version: 1;
  instruction: string;
  origin: string;
  requests: RecordedRequest[];
  /** Where the page was when the agent finished; replay lands here. */
  endUrl: string;
};

const version = 1;

/**
 * No test identity on purpose: the same precondition in two tests shares one
 * recording.
 */
export function recordingKey(origin: string, instruction: string, params: unknown): string {
  const input = JSON.stringify([version, origin, instruction, params ?? null]);
  return createHash('sha256').update(input).digest('hex');
}

const droppedHeaders = new Set([
  'cookie',
  'authorization',
  'proxy-authorization',
  'content-length',
  'host',
  'connection',
  'origin',
  'referer',
  'user-agent',
  'accept-encoding',
  'accept-language',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'te',
  'priority',
  'dnt',
  'via',
  'date',
  'expect',
]);

// Why not an allow-list: pages set arbitrary headers and a replay needs the
// ones the server reads. Names that look like credentials (API keys, CSRF and
// session tokens) are dropped instead, and a replay that needed one fails and
// falls back to the UI.
const credentialLike = /auth|token|key|secret|session|csrf|xsrf|cookie/;

/** Keeps the headers a page can set and that carry no credentials. */
export function recordableHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (droppedHeaders.has(lower) || lower.startsWith('sec-') || lower.startsWith('proxy-')) continue;
    if (credentialLike.test(lower)) continue;
    kept[lower] = value;
  }
  return kept;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRequest(value: unknown): RecordedRequest | undefined {
  if (!isRecord(value)) return undefined;
  const { method, url, headers, body, status } = value;
  if (typeof method !== 'string' || typeof url !== 'string') return undefined;
  if (typeof status !== 'number' || !Number.isInteger(status)) return undefined;
  if (!isRecord(headers) || !Object.values(headers).every((header) => typeof header === 'string')) return undefined;
  if (body !== undefined && typeof body !== 'string') return undefined;
  const request: RecordedRequest = { method, url, headers: headers as Record<string, string>, status };
  if (body !== undefined) request.body = body;
  return request;
}

/** The one place a file's content becomes a `Recording`; anything unexpected is a miss. */
export function parseRecording(value: unknown): Recording | undefined {
  if (!isRecord(value) || value.version !== version) return undefined;
  const { instruction, origin, requests, endUrl } = value;
  if (typeof instruction !== 'string' || typeof origin !== 'string' || typeof endUrl !== 'string') return undefined;
  if (!Array.isArray(requests)) return undefined;
  const parsed = requests.map(parseRequest);
  if (parsed.some((request) => request === undefined)) return undefined;
  return { version, instruction, origin, requests: parsed as RecordedRequest[], endUrl };
}

export function newRecording(
  origin: string,
  instruction: string,
  requests: RecordedRequest[],
  endUrl: string,
): Recording {
  return { version, instruction, origin, requests, endUrl };
}

/** One JSON file per key under `dir`. */
export function recordingStore(dir: string) {
  const fileOf = (key: string) => join(dir, `${key}.json`);
  return {
    async load(key: string): Promise<Recording | undefined> {
      let text: string;
      try {
        text = await readFile(fileOf(key), 'utf8');
      } catch {
        return undefined;
      }
      try {
        return parseRecording(JSON.parse(text));
      } catch {
        return undefined;
      }
    },
    async save(key: string, recording: Recording): Promise<void> {
      await mkdir(dir, { recursive: true });
      // Why: rename is atomic, so a parallel worker never reads half a file.
      const temporary = `${fileOf(key)}.${randomUUID()}.tmp`;
      await writeFile(temporary, `${JSON.stringify(recording, null, 2)}\n`);
      await rename(temporary, fileOf(key));
    },
    async remove(key: string): Promise<void> {
      await rm(fileOf(key), { force: true });
    },
  };
}

export type RecordingStore = ReturnType<typeof recordingStore>;
