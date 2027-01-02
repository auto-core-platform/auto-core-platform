import { describe, expect, it, vi } from 'vitest';
import {
  FiskalyAuthError,
  FiskalyTokenClient,
} from './fiskaly-token.client.js';
import type { FiskalyHttpResponse } from './fiskaly-http.js';

const credentials = { apiKey: 'key', apiSecret: 'secret' };
const keyLogin = { api_key: 'key', api_secret: 'secret' };

function authFetch(answers: Array<[number, Record<string, unknown>]>) {
  const bodies: unknown[] = [];
  const fetchImpl = ((_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(init.body as string));
    const [status, body] = answers.shift()!;
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as typeof fetch;
  return { bodies, fetchImpl };
}

const token = (
  n: number,
  lifetime = 3600,
): [number, Record<string, unknown>] => [
  200,
  {
    access_token: `access-${n}`,
    refresh_token: `refresh-${n}`,
    access_token_expires_in: lifetime,
  },
];

const respond = (status: number): FiskalyHttpResponse => ({
  status,
  body: null,
});

function client(fetchImpl: typeof fetch) {
  return new FiskalyTokenClient('https://auth.invalid', fetchImpl, 1000);
}

describe('FiskalyTokenClient', () => {
  it('refreshes after a 401 and repeats the same call once', async () => {
    const { bodies, fetchImpl } = authFetch([token(1), token(2)]);
    const request = vi
      .fn()
      .mockResolvedValueOnce(respond(401))
      .mockResolvedValueOnce(respond(200));

    await expect(client(fetchImpl).send(credentials, request)).resolves.toEqual(
      respond(200),
    );
    expect(request.mock.calls).toEqual([['access-1'], ['access-2']]);
    expect(bodies).toEqual([keyLogin, { refresh_token: 'refresh-1' }]);
  });

  it('logs in with key and secret when the refresh token is refused', async () => {
    const { bodies, fetchImpl } = authFetch([
      token(1),
      [401, { code: 'E_AUTHENTICATION_ERROR' }],
      token(3),
    ]);
    const request = vi
      .fn()
      .mockResolvedValueOnce(respond(401))
      .mockResolvedValueOnce(respond(200));

    await client(fetchImpl).send(credentials, request);

    expect(request.mock.calls.at(-1)).toEqual(['access-3']);
    expect(bodies).toEqual([
      keyLogin,
      { refresh_token: 'refresh-1' },
      keyLogin,
    ]);
  });

  it('renews an expired token before the next call', async () => {
    const { bodies, fetchImpl } = authFetch([token(1, 30), token(2)]);
    const request = vi.fn().mockResolvedValue(respond(200));
    const tokens = client(fetchImpl);

    await tokens.send(credentials, request);
    await tokens.send(credentials, request);

    expect(request.mock.calls).toEqual([['access-1'], ['access-2']]);
    expect(bodies).toHaveLength(2);
  });

  it('never runs the call when authentication fails', async () => {
    const { fetchImpl } = authFetch([[500, {}]]);
    const request = vi.fn();

    await expect(
      client(fetchImpl).send(credentials, request),
    ).rejects.toBeInstanceOf(FiskalyAuthError);
    expect(request).not.toHaveBeenCalled();
  });
});
