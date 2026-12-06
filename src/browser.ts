/**
 * The members of the `browser` fixture that arrange uses. Structural, so unit
 * tests pass fakes and the package imports nothing from `@e2e-dev/web` at run
 * time. `tests/typecheck/consumer.ts` checks the real `Browser` fits it.
 */
type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };

export interface UpstreamResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  body(): Promise<Uint8Array>;
}

export interface InterceptedRoute {
  readonly request: {
    readonly url: string;
    readonly method: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly postData?: string;
  };
  fetch(): Promise<UpstreamResponse>;
  fulfill(response: { status: number; headers: Record<string, string>; body: Uint8Array }): Promise<void>;
  /** `headers` replaces every request header; `undefined` drops one. */
  continue(overrides?: { headers?: Record<string, string | undefined> }): Promise<void>;
  fallback(): Promise<void>;
}

export interface ArrangeBrowser {
  url(): Promise<string>;
  goto(url: string): Promise<void>;
  reload(): Promise<void>;
  evaluate<T extends Json, Arg extends Json>(fn: (arg: Arg) => T | Promise<T>, arg: Arg): Promise<T>;
  route(pattern: RegExp, handler: (route: InterceptedRoute) => void | Promise<void>): Promise<void>;
  unroute(pattern: RegExp): Promise<void>;
}
