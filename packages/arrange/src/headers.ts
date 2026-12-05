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
// session tokens) are dropped instead, so they never reach the designer model
// or the cache. A replay that needed one fails and falls back to the UI.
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
