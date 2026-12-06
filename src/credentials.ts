import type { ArrangeBrowser } from './browser.ts';
import { credentialHeaders } from './headers.ts';

/**
 * A replayed request names the credential headers it needs in this header.
 * The watcher's route swaps it for their values, so a value never passes
 * through the page, a plan, or anything a report keeps.
 */
export const liveHeadersMarker = 'x-e2e-arrange-live';

const everyRequest = /^https?:\/\//;

/** The credential headers the page has sent during this test. Values stay inside. */
export type Credentials = {
  /** Remembers the credential headers of a request the page made. */
  note(url: string, headers: Readonly<Record<string, string>>): void;
  /** Whether the page has sent this header to this origin. */
  has(origin: string, name: string): boolean;
};

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * Watches the requests of the test's browser for credential headers, and adds
 * the latest values to each replayed request that asks for them. Every other
 * request goes on untouched.
 */
export async function watchCredentials(browser: ArrangeBrowser): Promise<Credentials> {
  const latest = new Map<string, Map<string, string>>();

  const credentials: Credentials = {
    note(url, headers) {
      const origin = originOf(url);
      if (origin === undefined || headers[liveHeadersMarker] !== undefined) return;
      for (const [name, value] of Object.entries(credentialHeaders(headers))) {
        let ofOrigin = latest.get(origin);
        if (!ofOrigin) latest.set(origin, (ofOrigin = new Map()));
        ofOrigin.set(name, value);
      }
    },
    has: (origin, name) => latest.get(origin)?.has(name.toLowerCase()) ?? false,
  };

  await browser.route(everyRequest, async (route) => {
    const { url, headers } = route.request;
    const wanted = headers[liveHeadersMarker];
    if (wanted === undefined) {
      credentials.note(url, headers);
      await route.fallback();
      return;
    }
    const known = latest.get(originOf(url) ?? '');
    const filled: Record<string, string | undefined> = { ...headers, [liveHeadersMarker]: undefined };
    for (const name of wanted.split(',')) {
      const value = known?.get(name.trim());
      if (value !== undefined) filled[name.trim()] = value;
    }
    await route.continue({ headers: filled });
  });

  return credentials;
}
