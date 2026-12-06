import type { Exchange } from './record.ts';
import {
  captureNames,
  capturePointer,
  fillJson,
  fillUrl,
  isOperationStep,
  missingFromGoal,
  type PageState,
  type Plan,
  type Vars,
} from './plan.ts';

/**
 * Whether the plan, filled with this run's values, describes what the run did:
 * each request has a recorded exchange with the same method, path, and status
 * that carried the credential headers the step asks for,
 * its captures resolve from the recorded response, and the goal holds for the
 * page the run ended on. Returns the first reason it does not, or `undefined`.
 * This is the guard against a wrong design before it is saved.
 *
 * An operation did not take part in the UI run, so the run cannot vouch for
 * it. Only its name is checked, against `operations`. What it would return is
 * unknown here, so every request and goal part that needs one of its captures
 * is left to the first replay.
 */
export function inconsistencyWithRun(
  plan: Plan,
  params: Readonly<Record<string, string>>,
  exchanges: readonly Exchange[],
  end: PageState,
  operations: readonly string[] = [],
): string | undefined {
  const capture: Record<string, string> = {};
  const vars: Vars = { param: params, capture };
  const unknown = new Set<string>();
  const knowable = (text: string) => !captureNames(text).some((name) => unknown.has(name));
  const used = new Set<Exchange>();
  try {
    for (const [index, step] of plan.steps.entries()) {
      const captured = Object.entries(step.capture ?? {});
      if (isOperationStep(step)) {
        if (!operations.includes(step.operation)) {
          return `step ${index + 1} names the operation "${step.operation}", which is not registered`;
        }
        // Filling proves that every placeholder in the input has a value by now.
        if (step.input !== undefined && knowable(JSON.stringify(step.input))) fillJson(step.input, vars);
        for (const [name] of captured) unknown.add(name);
        continue;
      }
      if (!knowable(step.url)) {
        for (const [name] of captured) unknown.add(name);
        continue;
      }
      const path = fillUrl(step.url, vars);
      const exchange = exchanges.find(
        (candidate) => !used.has(candidate) && candidate.method === step.method && candidate.path === path,
      );
      if (!exchange) return `step ${index + 1} (${step.method} ${path}) matches no request of the run`;
      used.add(exchange);
      if (exchange.status !== step.expectStatus) {
        return `step ${index + 1} expects status ${step.expectStatus}, the run saw ${exchange.status}`;
      }
      const absent = step.liveHeaders?.find((name) => !exchange.hiddenHeaders?.includes(name));
      if (absent !== undefined) {
        return `step ${index + 1} takes the header "${absent}" from the page, which the run's request did not carry`;
      }
      // Why only this one: a server that is sent `authorization` reads it, so a
      // step without it would be refused. Other credential headers may be optional.
      if (exchange.hiddenHeaders?.includes('authorization') && !step.liveHeaders?.includes('authorization')) {
        return `step ${index + 1} leaves out the "authorization" header the run's request carried; name it in liveHeaders`;
      }
      for (const [name, pointer] of captured) {
        const value = capturePointer(parseJson(exchange.responseBody), pointer);
        if (value === undefined) return `step ${index + 1} captures ${pointer}, which the recorded response lacks`;
        capture[name] = value;
      }
    }
    return missingFromGoal(plan.goal, vars, end, knowable);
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
