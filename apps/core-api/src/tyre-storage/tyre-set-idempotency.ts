import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export type TyreSetCreateIdempotency = { key: string; hash: string };

export function tyreSetIdempotencyConflict(): ConflictException {
  return new ConflictException({
    code: 'TYRE_SET_IDEMPOTENCY_CONFLICT',
    message:
      'TYRE_SET_IDEMPOTENCY_CONFLICT: The idempotency key was already used for another request.',
  });
}

export function normalizeIdempotencyKey(
  value: string | undefined,
): string | null {
  if (value === undefined) return null;
  const key = value.trim();
  if (key.length === 0 || key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new BadRequestException(
      `Idempotency-Key must be 1-${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
    );
  }
  return key;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }
  return value;
}

export function hashTyreSetCreateRequest(
  payload: unknown,
  userId: string,
  siteId: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify(canonicalize({ payload, userId, siteId })))
    .digest('hex');
}
