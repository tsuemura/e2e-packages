import type { ArrangeBrowser, InterceptedRoute } from './browser.ts';
import type { Credentials } from './credentials.ts';
import { credentialHeaders, recordableHeaders } from './headers.ts';

/** How long no new request must arrive after the last answer before recording stops. */
const quietMs = 100;
/** Response bodies kept per exchange; the check reads captures from them. */
const maxBodyChars = 20_000;
// The body arrives decoded and its length changes, so these would corrupt the answer.
const stale = new Set(['content-encoding', 'content-length', 'transfer-encoding']);
const readableTypes = /json|html|text\/plain|xml/i;

/** One same-origin HTTP exchange of the UI run. */
export type Exchange = {
  method: string;
  /** Path and query, relative to the origin. */
  path: string;
  headers: Record<string, string>;
  /** Names of the credential headers the request carried. Their values are never kept. */
  hiddenHeaders?: string[];
  /** As sent. A login body holds the password. */
  requestBody?: string;
  status: number;
  contentType: string;
  /** Kept for JSON, HTML, and text responses, cut at a limit. */
  responseBody?: string;
};

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type Recorder = {
  /** Stops recording and resolves with the exchanges, in the order the page sent them. */
  stop(): Promise<Exchange[]>;
};

/**
 * Records every request the page makes to `origin` until `stop`. Each one is
 * fetched and handed back unchanged, so the app cannot tell. Why `credentials`
 * is told of each request: this route answers it, so the watcher's own route
 * never sees it.
 */
export async function startRecording(
  browser: ArrangeBrowser,
  origin: string,
  credentials?: Credentials,
): Promise<Recorder> {
  const slots: (Exchange | undefined)[] = [];
  const inFlight: Promise<void>[] = [];
  const pattern = new RegExp(`^${escapeRegExp(origin)}/`);

  async function handle(route: InterceptedRoute, slot: number): Promise<void> {
    const { url, method, headers, postData } = route.request;
    credentials?.note(url, headers);
    let upstream;
    try {
      upstream = await route.fetch();
    } catch {
      await route.continue();
      return;
    }
    const body = await upstream.body();
    const answer: Record<string, string> = {};
    for (const [name, value] of Object.entries(upstream.headers)) {
      if (!stale.has(name.toLowerCase())) answer[name] = value;
    }
    await route.fulfill({ status: upstream.status, headers: answer, body });
    const contentType = Object.entries(upstream.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '';
    const { pathname, search } = new URL(url);
    const exchange: Exchange = {
      method,
      path: `${pathname}${search}`,
      headers: recordableHeaders(headers),
      status: upstream.status,
      contentType,
    };
    const hidden = Object.keys(credentialHeaders(headers));
    if (hidden.length > 0) exchange.hiddenHeaders = hidden;
    if (postData !== undefined) exchange.requestBody = postData;
    if (readableTypes.test(contentType)) exchange.responseBody = new TextDecoder().decode(body).slice(0, maxBodyChars);
    slots[slot] = exchange;
  }

  await browser.route(pattern, async (route) => {
    // A stream never ends, so waiting for its answer would hang `stop`.
    if (route.request.headers['accept']?.includes('text/event-stream')) {
      await route.fallback();
      return;
    }
    const pending = handle(route, slots.length);
    slots.push(undefined);
    inFlight.push(pending);
    await pending;
  });

  return {
    async stop() {
      // Why not unroute at once: `act` can return while a request is still
      // being fetched, and unrouting under it makes the browser send it a
      // second time. Its answer may also start another request, so wait
      // until none has arrived for a short while.
      let seen = -1;
      while (seen < inFlight.length) {
        seen = inFlight.length;
        await Promise.allSettled(inFlight);
        if (seen > 0) await new Promise((resolve) => setTimeout(resolve, quietMs));
      }
      await browser.unroute(pattern);
      await Promise.allSettled(inFlight);
      return slots.filter((slot) => slot !== undefined);
    },
  };
}
