import { UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  isValidTaskHmacWindow,
  issueTaskHmacWindow,
  type TaskHmacWindow,
} from '../common/services/task-hmac-window.js';

export type SignatureDispatchTaskClaims = {
  signatureRequestId: string;
  tenantId: string;
};

export type SignedSignatureDispatchTask = SignatureDispatchTaskClaims &
  TaskHmacWindow & {
    signature: string;
  };

/** The prefix keeps this signature from being replayed as another task kind. */
function canonicalClaims(
  claims: SignatureDispatchTaskClaims & TaskHmacWindow,
): string {
  return `signature-dispatch:${claims.signatureRequestId}:${claims.tenantId}:${claims.iat}:${claims.exp}`;
}

function hmac(
  claims: SignatureDispatchTaskClaims & TaskHmacWindow,
  secret: string,
): Buffer {
  return createHmac('sha256', secret).update(canonicalClaims(claims)).digest();
}

export function signSignatureDispatchTask(
  claims: SignatureDispatchTaskClaims,
  secret: string,
  nowMs: number = Date.now(),
): SignedSignatureDispatchTask {
  const full = { ...claims, ...issueTaskHmacWindow(nowMs) };
  return { ...full, signature: hmac(full, secret).toString('hex') };
}

export function verifySignatureDispatchTask(
  payload: unknown,
  secret: string,
  nowMs: number = Date.now(),
): SignatureDispatchTaskClaims {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new UnauthorizedException('Invalid signature dispatch task payload');
  }
  const record = payload as Record<string, unknown>;
  const { signatureRequestId, tenantId, iat, exp, signature } = record;
  if (
    Object.keys(record).length !== 5 ||
    typeof signatureRequestId !== 'string' ||
    signatureRequestId.length === 0 ||
    typeof tenantId !== 'string' ||
    tenantId.length === 0 ||
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(signature) ||
    !isValidTaskHmacWindow(iat, exp, nowMs)
  ) {
    throw new UnauthorizedException('Invalid signature dispatch task payload');
  }
  const claims = { signatureRequestId, tenantId };
  const expected = hmac(
    { ...claims, iat: iat as number, exp: exp as number },
    secret,
  );
  const provided = Buffer.from(signature, 'hex');
  if (
    expected.length !== provided.length ||
    !timingSafeEqual(expected, provided)
  ) {
    throw new UnauthorizedException(
      'Invalid signature dispatch task signature',
    );
  }
  return claims;
}
