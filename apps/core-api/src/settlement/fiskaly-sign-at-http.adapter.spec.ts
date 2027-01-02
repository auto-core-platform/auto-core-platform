import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { FiskalySignAtHttpAdapter } from './fiskaly-sign-at-http.adapter.js';
import {
  createRecordedFiskalyFetch,
  recordedFiskaly,
} from './fiskaly-recorded-fetch.test-fixtures.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';

const { ids, normalBody, authExample } = recordedFiskaly;
const BASE = `https://rksv.fiskaly.com/api/v1`;
const receiptUrl = `${BASE}/cash-register/${ids.cashRegisterId}/receipt/${ids.normalReceiptId}`;
const account = { tenantId: ids.tenantId, secretRef: 'ref-1' };
const params = {
  account,
  cashRegisterId: ids.cashRegisterId,
  receiptId: ids.normalReceiptId,
};
const credentials = {
  apiKey: 'synthetic-api-key',
  apiSecret: 'synthetic-api-secret',
};
const resolver = () => Promise.resolve(credentials);

describe('FiskalySignAtHttpAdapter (AUT-4497)', () => {
  const originalFlag = process.env.FISKALY_SIGN_AT_LIVE_ENABLED;

  beforeEach(() => {
    process.env.FISKALY_SIGN_AT_LIVE_ENABLED = 'true';
  });

  afterAll(() => {
    if (originalFlag === undefined) {
      delete process.env.FISKALY_SIGN_AT_LIVE_ENABLED;
    } else {
      process.env.FISKALY_SIGN_AT_LIVE_ENABLED = originalFlag;
    }
  });

  it('signs with one authentication and one PUT of the frozen body', async () => {
    const { fetchImpl, calls } = createRecordedFiskalyFetch();
    const adapter = new FiskalySignAtHttpAdapter(resolver, fetchImpl);

    const result = await adapter.signReceipt({ ...params, body: normalBody });

    expect(result).toMatchObject({
      kind: 'http',
      status: 200,
      requestId: 'synthetic-request',
      body: { _id: ids.normalReceiptId, _env: 'TEST', signed: true },
    });
    expect(calls).toEqual([
      {
        method: 'POST',
        url: `${BASE}/auth`,
        authorization: undefined,
        body: {
          api_key: credentials.apiKey,
          api_secret: credentials.apiSecret,
        },
      },
      {
        method: 'PUT',
        url: receiptUrl,
        authorization: `Bearer ${String(authExample.response.access_token)}`,
        body: normalBody,
      },
    ]);
  });

  it('retrieves the receipt after a lost answer, reusing the token', async () => {
    const { fetchImpl, calls, state } = createRecordedFiskalyFetch();
    const adapter = new FiskalySignAtHttpAdapter(resolver, fetchImpl);
    state.loseAnswer = true;

    await expect(
      adapter.signReceipt({ ...params, body: normalBody }),
    ).resolves.toEqual({ kind: 'transport', transport: 'timeout' });
    await expect(adapter.retrieveReceipt(params)).resolves.toMatchObject({
      kind: 'http',
      status: 200,
      body: { _id: ids.normalReceiptId, fon_validations: [] },
    });
    expect(calls.map((call) => call.method)).toEqual(['POST', 'PUT', 'GET']);
  });

  it('reports a broken connection as a lost answer', async () => {
    const recorded = createRecordedFiskalyFetch();
    const fetchImpl = ((input: string, init: RequestInit) =>
      input.endsWith('/auth')
        ? recorded.fetchImpl(input, init)
        : Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    const adapter = new FiskalySignAtHttpAdapter(resolver, fetchImpl);

    await expect(adapter.retrieveReceipt(params)).resolves.toEqual({
      kind: 'transport',
      transport: 'connection_lost',
    });
  });

  it.each([
    ['switched off', 'false', resolver],
    ['without a resolver', 'true', null],
    ['without keys for the register', 'true', () => Promise.resolve(null)],
  ])('sends nothing when %s', async (_name, flag, resolve) => {
    process.env.FISKALY_SIGN_AT_LIVE_ENABLED = flag;
    const { fetchImpl, calls } = createRecordedFiskalyFetch();
    const adapter = new FiskalySignAtHttpAdapter(resolve, fetchImpl);

    await expect(
      adapter.signReceipt({ ...params, body: normalBody }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(calls).toEqual([]);
  });

  it('keeps keys and tokens out of errors and logs when authentication fails', async () => {
    const logged = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    const fetchImpl = (() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            code: 'E_CLIENT_ERROR',
            message: `bad key ${credentials.apiSecret}`,
          }),
          { status: 401 },
        ),
      )) as typeof fetch;
    const adapter = new FiskalySignAtHttpAdapter(resolver, fetchImpl);

    const error = await adapter
      .signReceipt({ ...params, body: normalBody })
      .catch((caught: ServiceUnavailableException) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    const response = (error as ServiceUnavailableException).getResponse();
    expect(response).toEqual({
      code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
      message: 'fiskaly authentication failed.',
    });
    expect(logged.flatMap((spy) => spy.mock.calls)).toEqual([]);
    logged.forEach((spy) => spy.mockRestore());
  });
});
