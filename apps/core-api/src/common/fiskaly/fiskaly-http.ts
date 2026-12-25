/** One HTTP exchange with fiskaly, shared by SIGN AT and (later) SIGN DE. */
export type FiskalyFetch = typeof fetch;

export const FISKALY_HTTP_TIMEOUT_MS = 10_000;

export type FiskalyHttpResponse = {
  status: number;
  body: Record<string, unknown> | null;
  requestId?: string;
};

/** No answer arrived. The message never carries the request. */
export class FiskalyTransportError extends Error {
  constructor(readonly transport: 'timeout' | 'connection_lost') {
    super(`fiskaly request failed: ${transport}`);
    this.name = 'FiskalyTransportError';
  }
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export async function fiskalyHttp(
  fetchImpl: FiskalyFetch,
  url: string,
  init: { method: string; accessToken?: string; body?: unknown },
  timeoutMs: number,
): Promise<FiskalyHttpResponse> {
  const headers: Record<string, string> = {};
  if (init.accessToken) headers.Authorization = `Bearer ${init.accessToken}`;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const response = await fetchImpl(url, {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = parseJsonObject(await response.text());
    return {
      status: response.status,
      body,
      requestId: response.headers.get('request-id') ?? undefined,
    };
  } catch (error) {
    // Not `instanceof Error`: the abort reason is a DOMException, possibly of another realm.
    const name = (error as { name?: unknown } | null)?.name;
    throw new FiskalyTransportError(
      name === 'TimeoutError' || name === 'AbortError'
        ? 'timeout'
        : 'connection_lost',
    );
  }
}
