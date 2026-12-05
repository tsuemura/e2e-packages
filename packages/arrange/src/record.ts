import type { ArrangeBrowser, InterceptedRoute } from './browser.ts';
import { recordableHeaders, type RecordedRequest } from './recording.ts';

/** How long no new request must arrive after the last answer before recording stops. */
const quietMs = 100;
const readOnlyMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
// The body arrives decoded and its length changes, so these would corrupt the answer.
const stale = new Set(['content-encoding', 'content-length', 'transfer-encoding']);

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export type Recorder = {
  /** Stops recording and resolves with the requests, in the order the page sent them. */
  stop(): Promise<RecordedRequest[]>;
};

/**
 * Records the state-changing requests the page makes to `origin` until `stop`.
 * Each one is fetched and handed back unchanged, so the app cannot tell.
 */
export async function startRecording(browser: ArrangeBrowser, origin: string): Promise<Recorder> {
  const slots: (RecordedRequest | undefined)[] = [];
  const inFlight: Promise<void>[] = [];
  const pattern = new RegExp(`^${escapeRegExp(origin)}/`);

  async function handle(route: InterceptedRoute, slot: number): Promise<void> {
    const { url, method, headers, postData } = route.request;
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
    const recorded: RecordedRequest = { method, url, headers: recordableHeaders(headers), status: upstream.status };
    if (postData !== undefined) recorded.body = postData;
    slots[slot] = recorded;
  }

  await browser.route(pattern, async (route) => {
    if (readOnlyMethods.has(route.request.method.toUpperCase())) {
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
