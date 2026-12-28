/** Longest wait for any outside service (Brilliant, iHelpBD, Telegram). Vercel stops the function at 60 s. */
export const FETCH_TIMEOUT_MS = 20_000;

/**
 * fetch with a time limit. A service that never answers (slow, or blocking the caller's network)
 * gives a clear error instead of hanging until the host kills the request (a 504 on Vercel).
 * The error names only the host, never the URL (which can hold keys or passwords).
 */
export async function timedFetch(url: string, init: RequestInit = {}, ms = FETCH_TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch (e) {
    const host = (() => { try { return new URL(url).host; } catch { return 'the service'; } })();
    const name = (e as Error).name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new Error(`${host} did not answer within ${ms / 1000} s`);
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    throw new Error(`Could not reach ${host}: ${cause?.code || cause?.message || (e as Error).message}`);
  }
}
