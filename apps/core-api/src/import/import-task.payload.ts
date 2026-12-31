import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  isValidTaskHmacWindow,
  issueTaskHmacWindow,
  type TaskHmacWindow,
} from '../common/services/task-hmac-window.js';
import type { ImportWorkerPhase } from './import-job.worker-state.js';

export type ImportTaskPayload = {
  tenantId: string;
  jobId: string;
  phase: ImportWorkerPhase;
};

export type SignedImportTaskPayload = ImportTaskPayload &
  TaskHmacWindow & {
    signature: string;
  };

function signPayload(
  payload: ImportTaskPayload & TaskHmacWindow,
  secret: string,
): string {
  const body = `import-worker:v2:${payload.tenantId}:${payload.jobId}:${payload.phase}:${payload.iat}:${payload.exp}`;
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function signImportTaskPayload(
  payload: ImportTaskPayload,
  secret: string,
  nowMs: number = Date.now(),
): SignedImportTaskPayload {
  const full = { ...payload, ...issueTaskHmacWindow(nowMs) };
  return { ...full, signature: signPayload(full, secret) };
}

export function verifyImportTaskPayload(
  payload: SignedImportTaskPayload,
  secret: string,
  nowMs: number = Date.now(),
): ImportTaskPayload {
  if (!payload || !isValidTaskHmacWindow(payload.iat, payload.exp, nowMs)) {
    throw new Error('Expired or invalid import task payload window');
  }
  const expected = signPayload(payload, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(payload.signature, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new Error('Invalid import task signature');
  }
  return {
    tenantId: payload.tenantId,
    jobId: payload.jobId,
    phase: payload.phase,
  };
}
