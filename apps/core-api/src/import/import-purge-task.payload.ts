import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  isValidTaskHmacWindow,
  issueTaskHmacWindow,
  type TaskHmacWindow,
} from '../common/services/task-hmac-window.js';

export type ImportPurgeTaskPayload = {
  runId: string;
  sequence: number;
};

export type SignedImportPurgeTaskPayload = ImportPurgeTaskPayload &
  TaskHmacWindow & {
    signature: string;
  };

function signPayload(
  payload: ImportPurgeTaskPayload & TaskHmacWindow,
  secret: string,
): string {
  const body = `row-purge:${payload.runId}:${payload.sequence}:${payload.iat}:${payload.exp}`;
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function signImportPurgeTaskPayload(
  payload: ImportPurgeTaskPayload,
  secret: string,
  nowMs: number = Date.now(),
): SignedImportPurgeTaskPayload {
  const full = { ...payload, ...issueTaskHmacWindow(nowMs) };
  return { ...full, signature: signPayload(full, secret) };
}

export function verifyImportPurgeTaskPayload(
  payload: SignedImportPurgeTaskPayload,
  secret: string,
  nowMs: number = Date.now(),
): ImportPurgeTaskPayload {
  if (
    !payload ||
    typeof payload.runId !== 'string' ||
    !Number.isInteger(payload.sequence) ||
    payload.sequence < 0 ||
    typeof payload.signature !== 'string' ||
    !isValidTaskHmacWindow(payload.iat, payload.exp, nowMs)
  ) {
    throw new Error('Invalid import purge task payload structure');
  }

  const expected = signPayload(
    {
      runId: payload.runId,
      sequence: payload.sequence,
      iat: payload.iat,
      exp: payload.exp,
    },
    secret,
  );
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(payload.signature, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error('Invalid import purge task signature');
  }
  return {
    runId: payload.runId,
    sequence: payload.sequence,
  };
}
