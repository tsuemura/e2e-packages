import type { ActResult } from 'e2e';
import type { ArrangeBrowser } from './browser.ts';
import type { RecordedRequest, Recording } from './recording.ts';

type PageRequest = { method: string; url: string; headers: Record<string, string>; body: string | null };

// Why `redirect: 'manual'`: the recording side sees the 3xx itself, because
// `route.fetch()` does not follow redirects. The page reports a manual
// redirect as status 0, which `statusMatches` reads as any 3xx.
async function sendFromPage(request: PageRequest): Promise<number> {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    credentials: 'include',
    redirect: 'manual',
  });
  return response.status;
}

function statusMatches(recorded: number, replayed: number): boolean {
  if (replayed === 0) return recorded >= 300 && recorded < 400;
  return replayed === recorded;
}

async function replayRequest(browser: ArrangeBrowser, request: RecordedRequest): Promise<boolean> {
  try {
    const status = await browser.evaluate(sendFromPage, {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: request.body ?? null,
    });
    return statusMatches(request.status, status);
  } catch {
    return false;
  }
}

/**
 * Sends the recorded requests in order, from the page so the browser's own
 * cookie jar applies. Stops at the first failure and returns `undefined`, so
 * the caller falls back to the UI.
 */
export async function replayRecording(browser: ArrangeBrowser, recording: Recording): Promise<ActResult | undefined> {
  for (const request of recording.requests) {
    if (!(await replayRequest(browser, request))) return undefined;
  }
  if ((await browser.url()) === recording.endUrl) await browser.reload();
  else await browser.goto(recording.endUrl);
  const count = recording.requests.length;
  return {
    summary: `Replayed ${count} recorded request${count === 1 ? '' : 's'} from the network.`,
    modelCalls: 0,
    actions: 0,
  };
}
