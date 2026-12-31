import { BadRequestException } from '@nestjs/common';
import { parseIdempotencyKey } from '../../customer/customer-create-idempotency.service.js';

/** The key of a handover or a return: without it a repeated request could book twice. */
export function requireIdempotencyKey(rawKey: string | undefined): string {
  if (!rawKey?.trim()) {
    throw new BadRequestException({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
      message: 'Idempotency-Key header is required.',
    });
  }
  return parseIdempotencyKey(rawKey);
}
