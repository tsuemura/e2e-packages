import type { Exchange } from './record.ts';
import type { Operations } from './operations.ts';
import { parsePlanAnswer, type PageState, type Plan } from './plan.ts';

/** A model call, text in and text out. The package owns the prompt and the parsing. */
export type Designer = (prompt: string) => Promise<string>;

/** The page the run ended on. */
export type EndPage = PageState & { title: string };

export type DesignInput = {
  instruction: string;
  /** `unique()` values of this run by param name; the only values a plan may refer to by placeholder. */
  params: Readonly<Record<string, string>>;
  startPath: string;
  exchanges: readonly Exchange[];
  end: EndPage;
  /** What a plan may call besides requests. */
  operations?: Operations;
};

/** What the model reads of one response body. The full body stays in memory for the consistency check. */
const promptBodyChars = 2000;

function describe(exchange: Exchange) {
  const { method, path, headers, hiddenHeaders, requestBody, status, contentType, responseBody } = exchange;
  return {
    method,
    url: path,
    requestHeaders: headers,
    hiddenHeaders,
    requestBody,
    status,
    responseContentType: contentType,
    responseBody: responseBody?.slice(0, promptBodyChars),
  };
}

function operationsPart(operations: Operations): { intro: string; rules: string; shape: string } {
  const listed = Object.entries(operations).map(([name, { description, input }]) => ({ name, description, input }));
  if (listed.length === 0) return { intro: '', rules: '', shape: '' };
  return {
    intro: `Besides requests, the test can run these operations in its own process, outside the browser:
${JSON.stringify(listed, null, 1)}

`,
    rules: `
- A step is a request or an operation. An operation step names one of the operations above and gives its input as JSON (placeholders allowed in strings). Its "capture" maps a name to a JSON pointer into the value the operation returns.
- An operation does not carry the browser's cookies. It knows only what its input tells it.
- Requests and operations are candidates of equal standing and can be mixed. Choose per step whichever leaves the same state with the shorter plan and depends less on details that change. Follow an operation's description where it says when to use it.`,
    shape: `
An operation step has this shape instead: {"operation":"<name>","input":<JSON value>,"capture":{"name":"/pointer"}}`,
  };
}

// Why only for a session-long value: the replay sends the value the page last
// sent, and a per-request one (an idempotency key) would repeat an old request.
const liveHeadersRule = `
- "hiddenHeaders" names the credential headers a request carried. Their values are withheld from you. When a step's request needs one whose value stays the same for the whole session (an access token, a session-wide CSRF token), name it in that step's "liveHeaders", as in "liveHeaders":["authorization"]: the replay sends it with the value the page itself last sent. Never put such a header in "headers", and never list one whose value is made anew for each request.`;

export function designPrompt(input: DesignInput): string {
  const operations = operationsPart(input.operations ?? {});
  const liveHeaders = input.exchanges.some((exchange) => exchange.hiddenHeaders) ? liveHeadersRule : '';
  const steps = operations.intro === '' ? 'HTTP requests' : 'steps';
  return `You design a shortcut for the Arrange step of an end-to-end test.

An agent carried out this instruction through the UI of a web app:
  instruction: ${JSON.stringify(input.instruction)}
  params (values that differ on every run): ${JSON.stringify(input.params)}

Below are the page it started on, every same-origin HTTP exchange during the run in order, and the page it ended on.
Design (1) the smallest sequence of ${steps} that leaves the server in the same state as the UI run, (2) the URL to open afterwards so the browser shows the same kind of page the UI run ended on, and (3) a goal that tells whether a later run arrived.

${operations.intro}Rules:
- A later run has different param values and gets different server-issued values (ids, numbers). Nothing run-specific may be a literal in the plan. Write {{param:<name>}} for a param value and {{capture:<name>}} for a value captured from an earlier response in the plan.
- Requests are sent with fetch from inside the page, with the browser's cookies. Leave out requests that only read (page loads, assets) unless a later request needs a value from their response.
- "capture" maps a name to a JSON pointer into that step's JSON response body.
- Every URL is a path on the app's own origin, starting with a single "/".
- The goal is checked without a model: "url" is the expected path (placeholders allowed), "texts" are strings that must all be visible on the page (placeholders allowed). Pick texts that prove the data exists and that hold on every later run.${liveHeaders}${operations.rules}

Answer with one JSON object and nothing else, in this shape:
{"steps":[{"method":"POST","url":"/path","headers":{"content-type":"application/json"},"body":<JSON value or string or null>,"expectStatus":201,"capture":{"name":"/pointer"}}],"open":"/path","goal":{"url":"/path","texts":["..."]}}${operations.shape}

start page: ${input.startPath}
exchanges (response bodies are cut after ${promptBodyChars} characters):
${JSON.stringify(input.exchanges.map(describe), null, 1)}
end page:
${JSON.stringify({ url: input.end.path, title: input.end.title, text: input.end.text }, null, 1)}
`;
}

/** Asks the designer and parses its answer. Throws when the designer does, or answers with something that is not a plan. */
export async function designPlan(designer: Designer, input: DesignInput): Promise<Plan> {
  return parsePlanAnswer(await designer(designPrompt(input)));
}
