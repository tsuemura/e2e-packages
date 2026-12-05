import type { ActResult } from 'e2e';
import type { ArrangeBrowser } from './browser.ts';
import {
  capturePointer,
  fillBody,
  fillUrl,
  missingFromGoal,
  type PageState,
  type Plan,
  type Vars,
} from './plan.ts';

/** Pages render late, so the goal gets this long to show up. */
export const defaultGoalWaitMs = 3000;
const goalPollMs = 150;

type PageRequest = { method: string; url: string; headers: Record<string, string>; body: string | null };

// Why `redirect: 'manual'`: the recording side sees the 3xx itself, because
// `route.fetch()` does not follow redirects. The page reports a manual
// redirect as status 0, which `statusMatches` reads as any 3xx.
async function sendFromPage(request: PageRequest): Promise<{ status: number; text: string }> {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    credentials: 'include',
    redirect: 'manual',
  });
  return { status: response.status, text: response.type === 'opaqueredirect' ? '' : await response.text() };
}

function statusMatches(expected: number, actual: number): boolean {
  if (actual === 0) return expected >= 300 && expected < 400;
  return actual === expected;
}

// Runs in the page; the package's types have no DOM.
declare const document: { title: string; body: { innerText: string } | null };

/** Title is read too, for the design prompt. */
function readPage(): { title: string; text: string } {
  return { title: document.title, text: document.body?.innerText ?? '' };
}

/** Where the page is and what it shows. */
export async function readPageState(browser: ArrangeBrowser): Promise<PageState & { title: string }> {
  const { pathname, search } = new URL(await browser.url());
  const { title, text } = await browser.evaluate(readPage, null);
  return { path: `${pathname}${search}`, title, text };
}

export type Replayed = { ok: true; result: ActResult } | { ok: false; reason: string };

/**
 * Sends the plan's steps from the page, so the browser's own cookie jar
 * applies, opens the plan's page, and waits for its goal. Never throws: any
 * failure comes back as a reason, and the caller falls back to the UI.
 */
export async function replayPlan(
  browser: ArrangeBrowser,
  origin: string,
  plan: Plan,
  params: Readonly<Record<string, string>>,
  goalWaitMs = defaultGoalWaitMs,
): Promise<Replayed> {
  const capture: Record<string, string> = {};
  const vars: Vars = { param: params, capture };
  try {
    for (const [index, step] of plan.steps.entries()) {
      const { status, text } = await browser.evaluate(sendFromPage, {
        method: step.method,
        url: fillUrl(step.url, vars),
        headers: step.headers ?? {},
        body: fillBody(step, vars),
      });
      if (!statusMatches(step.expectStatus, status)) {
        return { ok: false, reason: `step ${index + 1} answered ${status}, expected ${step.expectStatus}` };
      }
      for (const [name, pointer] of Object.entries(step.capture ?? {})) {
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          return { ok: false, reason: `step ${index + 1} answered with no JSON to capture ${name} from` };
        }
        const value = capturePointer(json, pointer);
        if (value === undefined) return { ok: false, reason: `step ${index + 1} has nothing at ${pointer}` };
        capture[name] = value;
      }
    }
    await browser.goto(new URL(fillUrl(plan.open, vars), origin).href);
    const deadline = Date.now() + goalWaitMs;
    for (;;) {
      const missing = missingFromGoal(plan.goal, vars, await readPageState(browser));
      if (missing === undefined) break;
      if (Date.now() >= deadline) return { ok: false, reason: missing };
      await new Promise((resolve) => setTimeout(resolve, goalPollMs));
    }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
  const count = plan.steps.length;
  return {
    ok: true,
    result: {
      summary: `Replayed a designed plan of ${count} request${count === 1 ? '' : 's'} and reached its goal.`,
      modelCalls: 0,
      actions: 0,
    } as ActResult,
  };
}
