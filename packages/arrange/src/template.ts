import type { Slots } from './params.ts';
import type { RecordedRequest } from './recording.ts';

/** What a recording stores and a replay sends: the parts that can hold a slot's value. */
export type Templatable = { requests: RecordedRequest[]; endUrl: string };

const minValueLength = 4;

/**
 * Placeholder grammar: `{{param:<pointer>}}` for the value as given and
 * `{{param:<pointer>|<encoding>}}` for another spelling, closed by the first
 * `}}`. It is e2e's own grammar for `unique()` slots in its trace cache. It
 * is plain text with no quote or backslash of its own, so it survives sitting
 * inside a JSON string. In a pointer, `~2` spells a pipe and `~3` a brace that
 * would begin the closing delimiter.
 */
const prefix = '{{param:';
const placeholderPattern = /\{\{param:(.*?)\}\}/gsu;

type Encoding = 'json' | 'uri' | 'form';

const encoders: Readonly<Record<Encoding, (value: string) => string>> = {
  // The inside of a JSON string literal, as a JSON request body spells it.
  json: (value) => JSON.stringify(value).slice(1, -1),
  uri: encodeURIComponent,
  // What a form or `URLSearchParams` writes: `+` for a space.
  form: (value) => new URLSearchParams([['v', value]]).toString().slice(2),
};

function encode(encoding: Encoding | undefined, value: string): string | undefined {
  try {
    return encoding === undefined ? value : encoders[encoding](value);
  } catch {
    // An unpaired surrogate has no percent-encoding.
    return undefined;
  }
}

function placeholder(path: string, encoding: Encoding | undefined): string {
  const spelled = path.replaceAll('|', '~2').replaceAll(/\}(?=\}|$)/gu, '~3');
  return `${prefix}${spelled}${encoding === undefined ? '' : `|${encoding}`}}}`;
}

function readPlaceholder(inner: string): { path: string; encoding: Encoding | undefined } | undefined {
  const bar = inner.lastIndexOf('|');
  const encoding = bar === -1 ? undefined : inner.slice(bar + 1);
  if (encoding !== undefined && !Object.hasOwn(encoders, encoding)) return undefined;
  const spelled = bar === -1 ? inner : inner.slice(0, bar);
  return { path: spelled.replaceAll('~2', '|').replaceAll('~3', '}'), encoding: encoding as Encoding | undefined };
}

type Spelling = { text: string; placeholder: string; path: string };

/**
 * Every distinct spelling of every slot's value, longest first so a longer
 * spelling is claimed whole. Why `context` goes first: a plain value such as
 * `alice` is spelled the same in every encoding, and the placeholder must
 * name the one its surroundings need, or a later value with a quote or an
 * ampersand would be written unescaped.
 */
function spellings(slots: Slots, context?: Encoding): Spelling[] {
  const out: Spelling[] = [];
  for (const [path, value] of slots) {
    const seen = new Set<string>();
    for (const encoding of [context, undefined, ...(Object.keys(encoders) as Encoding[])]) {
      const text = encode(encoding, value);
      if (text === undefined || text === '' || seen.has(text)) continue;
      seen.add(text);
      out.push({ text, placeholder: placeholder(path, encoding), path });
    }
  }
  return out.toSorted((a, b) => b.text.length - a.text.length || (a.path < b.path ? -1 : 1));
}

function bodyEncoding(contentType: string | undefined): Encoding | undefined {
  if (contentType?.includes('json')) return 'json';
  if (contentType?.includes('x-www-form-urlencoded')) return 'form';
  return undefined;
}

/** Two slots that share a spelling, or one spelled inside another, leave the text unable to say which slot it holds. */
function isAmbiguous(slots: Slots, all: readonly Spelling[]): boolean {
  if ([...slots.values()].some((value) => value.length < minValueLength)) return true;
  return all.some((a) => all.some((b) => a.path !== b.path && a.text.includes(b.text)));
}

/** Replaces each spelling, tracking which text is still literal so a value never matches inside a placeholder written a moment ago. */
function templateText(text: string, all: readonly Spelling[], used: Set<string>): string {
  let segments = [{ literal: true, text }];
  for (const spelling of all) {
    segments = segments.flatMap((segment) => {
      if (!segment.literal || !segment.text.includes(spelling.text)) return [segment];
      used.add(spelling.path);
      return segment.text
        .split(spelling.text)
        .flatMap((part, index) => [
          ...(index > 0 ? [{ literal: false, text: spelling.placeholder }] : []),
          ...(part === '' ? [] : [{ literal: true, text: part }]),
        ]);
    });
  }
  return segments.map((segment) => segment.text).join('');
}

/**
 * Replaces each slot's recorded value in the requests' urls and bodies and in
 * the end url with a placeholder. Returns undefined when the recording would
 * not replay this value faithfully, so the caller saves nothing: the slots are
 * ambiguous, a value appears in no request, or recorded text already looks
 * like a placeholder. Header values are left as recorded.
 */
export function templateRecording(recorded: Templatable, slots: Slots): Templatable | undefined {
  if (slots.size === 0) return recorded;
  const all = spellings(slots);
  if (isAmbiguous(slots, all)) return undefined;
  const texts = [...recorded.requests.flatMap((request) => [request.url, request.body ?? '']), recorded.endUrl];
  if (texts.some((text) => text.includes(prefix))) return undefined;

  const used = new Set<string>();
  const inUrl = spellings(slots, 'uri');
  const requests = recorded.requests.map((request) => {
    const url = templateText(request.url, inUrl, used);
    if (request.body === undefined) return { ...request, url };
    const inBody = spellings(slots, bodyEncoding(request.headers['content-type']));
    return { ...request, url, body: templateText(request.body, inBody, used) };
  });
  if ([...slots.keys()].some((path) => !used.has(path))) return undefined;
  return { requests, endUrl: templateText(recorded.endUrl, inUrl, new Set()) };
}

function expandText(text: string, slots: Slots): string | undefined {
  let complete = true;
  const expanded = text.replace(placeholderPattern, (_match, inner: string) => {
    const read = readPlaceholder(inner);
    const value = read && slots.get(read.path);
    const filled = value === undefined ? undefined : encode(read?.encoding, value);
    if (filled === undefined) complete = false;
    return filled ?? '';
  });
  return complete ? expanded : undefined;
}

/** Fills each placeholder with this call's value in the encoding it names; undefined when one names a slot this call lacks. */
export function fillRecording(recorded: Templatable, slots: Slots): Templatable | undefined {
  if (slots.size === 0) return recorded;
  const requests: RecordedRequest[] = [];
  for (const request of recorded.requests) {
    const url = expandText(request.url, slots);
    const body = request.body === undefined ? undefined : expandText(request.body, slots);
    if (url === undefined || (request.body !== undefined && body === undefined)) return undefined;
    requests.push(body === undefined ? { ...request, url } : { ...request, url, body });
  }
  const endUrl = expandText(recorded.endUrl, slots);
  return endUrl === undefined ? undefined : { requests, endUrl };
}
