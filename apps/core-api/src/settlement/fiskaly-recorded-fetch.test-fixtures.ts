/**
 * `fetch` that answers from the recorded answers in at-settlement-rksv.fixtures.json,
 * so specs drive the real HTTP adapter without opening a socket.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const recordedFiskaly = JSON.parse(
  readFileSync(
    join(
      process.cwd(),
      '../../docs/internal/02-Feature-Specs/Finance/at-settlement-rksv.fixtures.json',
    ),
    'utf8',
  ),
) as {
  ids: Record<string, string>;
  normalBody: Record<string, unknown>;
  signedNormalResponse: Record<string, unknown>;
  authExample: { response: Record<string, unknown> };
};

export type RecordedCall = {
  method: string;
  url: string;
  authorization?: string;
  body?: Record<string, unknown>;
};

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'request-id': 'synthetic-request' },
  });
}

export function createRecordedFiskalyFetch() {
  const calls: RecordedCall[] = [];
  const receipts = new Map<string, Record<string, unknown>>();
  /** `loseAnswer`: the next PUT is signed by the provider, but no answer arrives. */
  const state = { loseAnswer: false, env: 'TEST' };

  const fetchImpl = ((input: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const call: RecordedCall = {
      method: init.method!,
      url: input,
      authorization: headers.Authorization,
      body: init.body
        ? (JSON.parse(init.body as string) as Record<string, unknown>)
        : undefined,
    };
    calls.push(call);
    if (input.endsWith('/api/v1/auth')) {
      return Promise.resolve(answer(200, recordedFiskaly.authExample.response));
    }
    const receiptId = input.split('/').at(-1)!;
    if (call.method === 'PUT') {
      receipts.set(receiptId, {
        ...recordedFiskaly.signedNormalResponse,
        _id: receiptId,
        _env: state.env,
      });
      if (state.loseAnswer) {
        state.loseAnswer = false;
        return Promise.reject(new DOMException('lost', 'TimeoutError'));
      }
      return Promise.resolve(answer(200, receipts.get(receiptId)));
    }
    const stored = receipts.get(receiptId);
    return Promise.resolve(
      stored
        ? answer(200, { ...stored, fon_validations: [] })
        : answer(404, { status_code: 404, code: 'E_RECEIPT_NOT_FOUND' }),
    );
  }) as unknown as typeof fetch;

  return { fetchImpl, calls, state };
}
