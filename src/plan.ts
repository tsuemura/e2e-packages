import { recordableHeaders } from './headers.ts';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface PlanStep {
  method: string;
  /** A same-origin path; may hold placeholders. */
  url: string;
  headers?: Record<string, string>;
  /** A JSON value is serialized after filling; a string is sent as is after filling. */
  body?: JsonValue | string | null;
  expectStatus: number;
  /** Name to JSON Pointer into this step's JSON response. */
  capture?: Record<string, string>;
}

/**
 * What a designer model proposes and the cache stores. Placeholders:
 * `{{param:<name>}}` for a `unique()` param, `{{capture:<name>}}` for a value
 * captured by an earlier step.
 */
export interface Plan {
  steps: PlanStep[];
  /** The path to open after the steps. */
  open: string;
  /** Checked without a model. */
  goal: { url: string; texts: string[] };
}

export type Vars = {
  param: Readonly<Record<string, string>>;
  capture: Readonly<Record<string, string>>;
};

const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string');
}

function isJson(value: unknown): value is JsonValue {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (Array.isArray(value)) return value.every(isJson);
  return isRecord(value) && Object.values(value).every(isJson);
}

/** A path on the app's own origin. A placeholder cannot start one, so a filled value cannot leave the origin. */
function checkPath(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    throw new Error(`${what} must be a same-origin path starting with a single "/"`);
  }
  return value;
}

function parseStep(value: unknown, index: number): PlanStep {
  const what = `steps[${index}]`;
  if (!isRecord(value)) throw new Error(`${what} must be an object`);
  const { method, url, headers, body, expectStatus, capture } = value;
  if (typeof method !== 'string' || !methods.has(method.toUpperCase())) {
    throw new Error(`${what}.method must be one of ${[...methods].join(', ')}`);
  }
  if (typeof expectStatus !== 'number' || !Number.isInteger(expectStatus) || expectStatus < 100 || expectStatus > 599) {
    throw new Error(`${what}.expectStatus must be an HTTP status`);
  }
  const step: PlanStep = { method: method.toUpperCase(), url: checkPath(url, `${what}.url`), expectStatus };
  if (headers !== undefined) {
    if (!isStringRecord(headers)) throw new Error(`${what}.headers must map names to strings`);
    if (Object.keys(recordableHeaders(headers)).length !== Object.keys(headers).length) {
      throw new Error(`${what}.headers must not hold credentials or headers a page cannot set`);
    }
    step.headers = headers;
  }
  if (body !== undefined) {
    if (!isJson(body)) throw new Error(`${what}.body must be JSON`);
    step.body = body;
  }
  if (capture !== undefined) {
    if (!isStringRecord(capture) || !Object.values(capture).every((pointer) => pointer.startsWith('/'))) {
      throw new Error(`${what}.capture must map names to JSON Pointers starting with "/"`);
    }
    step.capture = capture;
  }
  return step;
}

/** The one place a model's answer or a stored file becomes a `Plan`. Throws with the reason. */
export function parsePlan(value: unknown): Plan {
  if (!isRecord(value)) throw new Error('the plan must be an object');
  const { steps, open, goal } = value;
  if (!Array.isArray(steps) || steps.length === 0) throw new Error('steps must be a non-empty array');
  if (!isRecord(goal)) throw new Error('goal must be an object');
  const { url, texts } = goal;
  if (!Array.isArray(texts) || texts.length === 0 || !texts.every((text) => typeof text === 'string' && text !== '')) {
    throw new Error('goal.texts must be a non-empty array of non-empty strings');
  }
  return {
    steps: steps.map(parseStep),
    open: checkPath(open, 'open'),
    goal: { url: checkPath(url, 'goal.url'), texts: texts as string[] },
  };
}

/** The answer of a designer: the first `{` to the last `}`, so prose or a code fence around it does no harm. */
export function parsePlanAnswer(answer: string): Plan {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('the answer holds no JSON object');
  let json: unknown;
  try {
    json = JSON.parse(answer.slice(start, end + 1));
  } catch {
    throw new Error('the answer is not valid JSON');
  }
  return parsePlan(json);
}

const placeholderPattern = /\{\{(param|capture):([^{}]+?)\}\}/g;

/** Replaces each placeholder with its value, passed through `encode`. Throws for a name nothing defines. */
export function fillText(text: string, vars: Vars, encode: (value: string) => string = (value) => value): string {
  return text.replace(placeholderPattern, (_match, kind: 'param' | 'capture', name: string) => {
    const value = vars[kind][name];
    if (value === undefined) throw new Error(`no ${kind} named "${name}"`);
    return encode(value);
  });
}

/** A URL is filled with percent-encoded values. */
export const fillUrl = (url: string, vars: Vars): string => fillText(url, vars, encodeURIComponent);

function fillJson(value: JsonValue, vars: Vars): JsonValue {
  if (typeof value === 'string') return fillText(value, vars);
  if (Array.isArray(value)) return value.map((entry) => fillJson(entry, vars));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, fillJson(entry, vars)]));
  }
  return value;
}

function headerValue(headers: Record<string, string> | undefined, name: string): string | undefined {
  return Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1];
}

/** The request body as text, or `null` for none. A string body is percent-encoded only for a form content type. */
export function fillBody(step: PlanStep, vars: Vars): string | null {
  const { body } = step;
  if (body === undefined || body === null) return null;
  if (typeof body !== 'string') return JSON.stringify(fillJson(body, vars));
  const form = headerValue(step.headers, 'content-type')?.toLowerCase().includes('application/x-www-form-urlencoded');
  return fillText(body, vars, form ? encodeURIComponent : undefined);
}

/** RFC 6901 lookup. Only a string, number, or boolean can be captured; anything else is `undefined`. */
export function capturePointer(document: unknown, pointer: string): string | undefined {
  let current: unknown = document;
  for (const raw of pointer.split('/').slice(1)) {
    const key = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(current) && /^\d+$/.test(key)) current = current[Number(key)];
    else if (isRecord(current) && Object.hasOwn(current, key)) current = current[key];
    else return undefined;
  }
  return ['string', 'number', 'boolean'].includes(typeof current) ? String(current) : undefined;
}

/** What the page shows: its path with query, and its text. */
export type PageState = { path: string; text: string };

/** The goal's filled url and texts against the page. Returns the first thing missing, or `undefined` when reached. */
export function missingFromGoal(goal: Plan['goal'], vars: Vars, page: PageState): string | undefined {
  const url = fillUrl(goal.url, vars);
  if (page.path !== url) return `the page is at ${page.path}, not ${url}`;
  for (const text of goal.texts) {
    const filled = fillText(text, vars);
    if (!page.text.includes(filled)) return `the page does not show "${filled}"`;
  }
  return undefined;
}
