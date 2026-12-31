import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  isValidTaskHmacWindow,
  issueTaskHmacWindow,
  type TaskHmacWindow,
} from '../common/services/task-hmac-window.js';

const CONTEXT = 'domain-event-consumer:v1';

export type DomainEventConsumerTaskClaims = {
  tenantId: string;
  consumerKey: string;
};

export type SignedDomainEventConsumerTaskPayload =
  DomainEventConsumerTaskClaims &
    TaskHmacWindow & {
      signature: string;
    };

export class InvalidDomainEventConsumerTaskSignatureError extends Error {
  constructor() {
    super('Invalid domain event consumer task signature');
    this.name = 'InvalidDomainEventConsumerTaskSignatureError';
  }
}

function canonicalString(
  claims: DomainEventConsumerTaskClaims & TaskHmacWindow,
): string {
  return `${CONTEXT}:${claims.consumerKey}:${claims.tenantId}:${claims.iat}:${claims.exp}`;
}

function hmacHex(
  claims: DomainEventConsumerTaskClaims & TaskHmacWindow,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(canonicalString(claims))
    .digest('hex');
}

function signaturesMatch(expected: string, actual: unknown): boolean {
  if (
    typeof actual !== 'string' ||
    actual.length !== expected.length ||
    !/^[0-9a-f]+$/i.test(actual)
  ) {
    return false;
  }
  const left = Buffer.from(expected, 'hex');
  const right = Buffer.from(actual, 'hex');
  if (left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export function signDomainEventConsumerTaskPayload(
  claims: DomainEventConsumerTaskClaims,
  secret: string,
  nowMs: number = Date.now(),
): SignedDomainEventConsumerTaskPayload {
  const full = { ...claims, ...issueTaskHmacWindow(nowMs) };
  return { ...full, signature: hmacHex(full, secret) };
}

export function verifyDomainEventConsumerTaskPayload(
  record: unknown,
  secret: string,
  nowMs: number = Date.now(),
): DomainEventConsumerTaskClaims {
  if (!record || typeof record !== 'object') {
    throw new InvalidDomainEventConsumerTaskSignatureError();
  }
  const { tenantId, consumerKey, iat, exp, signature } = record as Record<
    string,
    unknown
  >;
  if (
    typeof tenantId !== 'string' ||
    typeof consumerKey !== 'string' ||
    !isValidTaskHmacWindow(iat, exp, nowMs)
  ) {
    throw new InvalidDomainEventConsumerTaskSignatureError();
  }
  const claims: DomainEventConsumerTaskClaims = { tenantId, consumerKey };
  if (
    !signaturesMatch(
      hmacHex(
        { ...claims, iat: iat as number, exp: exp as number },
        secret,
      ),
      signature,
    )
  ) {
    throw new InvalidDomainEventConsumerTaskSignatureError();
  }
  return claims;
}
