import type { Exchange } from './record.ts';
import {
  capturePointer,
  fillUrl,
  missingFromGoal,
  type PageState,
  type Plan,
  type Vars,
} from './plan.ts';

/**
 * Whether the plan, filled with this run's values, describes what the run did:
 * each step has a recorded exchange with the same method, path, and status,
 * its captures resolve from the recorded response, and the goal holds for the
 * page the run ended on. Returns the first reason it does not, or `undefined`.
 * This is the guard against a wrong design before it is saved.
 */
export function inconsistencyWithRun(
  plan: Plan,
  params: Readonly<Record<string, string>>,
  exchanges: readonly Exchange[],
  end: PageState,
): string | undefined {
  const capture: Record<string, string> = {};
  const vars: Vars = { param: params, capture };
  const used = new Set<Exchange>();
  try {
    for (const [index, step] of plan.steps.entries()) {
      const path = fillUrl(step.url, vars);
      const exchange = exchanges.find(
        (candidate) => !used.has(candidate) && candidate.method === step.method && candidate.path === path,
      );
      if (!exchange) return `step ${index + 1} (${step.method} ${path}) matches no request of the run`;
      used.add(exchange);
      if (exchange.status !== step.expectStatus) {
        return `step ${index + 1} expects status ${step.expectStatus}, the run saw ${exchange.status}`;
      }
      for (const [name, pointer] of Object.entries(step.capture ?? {})) {
        const value = capturePointer(parseJson(exchange.responseBody), pointer);
        if (value === undefined) return `step ${index + 1} captures ${pointer}, which the recorded response lacks`;
        capture[name] = value;
      }
    }
    return missingFromGoal(plan.goal, vars, end);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function parseJson(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}
