import { describe, expect, it } from 'vitest';
import type { RecordedRequest } from '../../src/recording.ts';
import { fillRecording, templateRecording } from '../../src/template.ts';

const origin = 'http://localhost:3000';
// A space, a quote, `@` and `+` tell the four spellings apart.
const recordedValue = 'Ada "L" a+b@x y';
const nextValue = 'Bob "M" c+d@z w';

const request = (url: string, body?: string): RecordedRequest => ({
  method: 'POST',
  url,
  headers: { 'content-type': 'application/json' },
  ...(body !== undefined && { body }),
  status: 201,
});
const slotsOf = (value: string) => new Map([['/name', value]]);
const spellingsOf = (value: string) => ({
  raw: value,
  json: JSON.stringify(value).slice(1, -1),
  uri: encodeURIComponent(value),
  form: new URLSearchParams([['v', value]]).toString().slice(2),
});

describe('templateRecording and fillRecording', () => {
  it.each(['raw', 'json', 'uri', 'form'] as const)('round-trips a value spelled as %s', (encoding) => {
    const url = `${origin}/api/${spellingsOf(recordedValue)[encoding]}`;
    const body = `body ${spellingsOf(recordedValue)[encoding]}`;

    const templated = templateRecording({ requests: [request(url, body)], endUrl: url }, slotsOf(recordedValue));

    expect(templated).toBeDefined();
    expect(JSON.stringify(templated)).not.toContain(recordedValue);
    expect(templated?.requests[0]?.url).toContain('{{param:/name');
    const filled = fillRecording(templated as never, slotsOf(nextValue));
    const next = `${origin}/api/${spellingsOf(nextValue)[encoding]}`;
    expect(filled).toEqual({ requests: [request(next, `body ${spellingsOf(nextValue)[encoding]}`)], endUrl: next });
  });

  it('templates every spelling in one text and in a JSON body', () => {
    const { json, uri, form } = spellingsOf(recordedValue);
    const body = `{"name":"${json}"}`;
    const url = `${origin}/s?q=${form}&path=${uri}`;
    const templated = templateRecording({ requests: [request(url, body)], endUrl: `${origin}/` }, slotsOf(recordedValue));
    const filled = fillRecording(templated as never, slotsOf(nextValue));
    expect(filled?.requests[0]?.body).toBe(`{"name":"${JSON.stringify(nextValue).slice(1, -1)}"}`);
    expect(JSON.parse(filled?.requests[0]?.body ?? '')).toEqual({ name: nextValue });
    expect(filled?.requests[0]?.url).toBe(`${origin}/s?q=${spellingsOf(nextValue).form}&path=${spellingsOf(nextValue).uri}`);
  });

  it('escapes a later value for its surroundings when the recorded value was plain', () => {
    const recorded = {
      requests: [request(`${origin}/api/users?name=alice`, '{"name":"alice"}')],
      endUrl: `${origin}/users/alice`,
    };

    const templated = templateRecording(recorded, slotsOf('alice'));
    const filled = templated && fillRecording(templated, slotsOf('a "b" & c'));

    expect(filled?.requests[0]?.body).toBe('{"name":"a \\"b\\" & c"}');
    expect(filled?.requests[0]?.url).toBe(`${origin}/api/users?name=${encodeURIComponent('a "b" & c')}`);
    expect(filled?.endUrl).toBe(`${origin}/users/${encodeURIComponent('a "b" & c')}`);
  });

  it('leaves header values as recorded', () => {
    const withHeader = { ...request(`${origin}/a/${recordedValue}`), headers: { 'x-name': recordedValue } };
    const templated = templateRecording({ requests: [withHeader], endUrl: `${origin}/` }, slotsOf(recordedValue));
    expect(templated?.requests[0]?.headers).toEqual({ 'x-name': recordedValue });
  });

  it('returns the recording untouched when there are no slots', () => {
    const recorded = { requests: [request(`${origin}/a`, '{{param:/x}}')], endUrl: `${origin}/` };
    expect(templateRecording(recorded, new Map())).toBe(recorded);
    expect(fillRecording(recorded, new Map())).toBe(recorded);
  });

  it('fills slots at their own paths', () => {
    const slots = new Map([
      ['/a', 'first value'],
      ['/b/0', 'second value'],
    ]);
    const recorded = { requests: [request(`${origin}/x`, 'first value and second value')], endUrl: `${origin}/` };
    const templated = templateRecording(recorded, slots);
    const filled = fillRecording(
      templated as never,
      new Map([
        ['/a', 'other one'],
        ['/b/0', 'other two'],
      ]),
    );
    expect(filled?.requests[0]?.body).toBe('other one and other two');
  });

  it('does not fill a slot this call lacks', () => {
    const templated = templateRecording({ requests: [request(`${origin}/a`, recordedValue)], endUrl: `${origin}/` }, slotsOf(recordedValue));
    expect(fillRecording(templated as never, new Map([['/other', nextValue]]))).toBeUndefined();
  });
});

describe('what is not templated, so nothing is saved', () => {
  const carrying = { requests: [request(`${origin}/a`, 'this is the value')], endUrl: `${origin}/` };

  it('a slot whose value appears in no request url or body', () => {
    const slots = new Map([
      ['/a', 'the value'],
      ['/b', 'absent'],
    ]);
    expect(templateRecording(carrying, slots)).toBeUndefined();
    expect(templateRecording({ ...carrying, endUrl: `${origin}/the value` }, slotsOf('the value'))).toBeDefined();
    expect(templateRecording({ requests: [request(`${origin}/a`)], endUrl: `${origin}/the+value` }, slotsOf('the value'))).toBeUndefined();
  });

  it.each([
    ['equal values', [['/a', 'same value'], ['/b', 'same value']]],
    ['one value inside another', [['/a', 'Ada Lovelace'], ['/b', 'Ada']]],
    ['a value shorter than 4', [['/a', 'abc']]],
    ['one value spelled inside another one encoded', [['/a', 'a b c d'], ['/b', 'a%20b']]],
  ] as const)('ambiguous slots: %s', (_name, entries) => {
    const body = entries.map(([, value]) => value).join(' ');
    const slots = new Map<string, string>(entries);
    expect(templateRecording({ requests: [request(`${origin}/a`, body)], endUrl: `${origin}/` }, slots)).toBeUndefined();
  });

  it('recorded text that already looks like a placeholder', () => {
    const recorded = { requests: [request(`${origin}/a`, 'the value {{param:/x}}')], endUrl: `${origin}/` };
    expect(templateRecording(recorded, slotsOf('the value'))).toBeUndefined();
  });
});
