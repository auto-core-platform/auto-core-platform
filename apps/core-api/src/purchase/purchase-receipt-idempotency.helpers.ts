import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  hashIdempotencyBody,
  parseIdempotencyKey,
} from '../customer/customer-create-idempotency.service.js';

export const PURCHASE_RECEIPT_IDEMPOTENCY_SCOPE = 'purchase-orders.receive';
const TTL_MS = 24 * 60 * 60 * 1000;

export interface ReceiptRequestKey {
  key: string;
  /** Everything the receipt books; the same key with another content is refused. */
  content: unknown;
}

/**
 * Claims the key of one receive dialog (purchase order, or booking in one part) inside the receipt's own transaction, so key and booking commit or roll back
 * together (AUT-3289). A parallel request with the same key waits on the unique index until the first one is done.
 * Returns false when the key has already booked: the caller must not book again.
 */
export async function claimReceiptKey(
  tx: Prisma.TransactionClient,
  tenantId: string,
  resourceId: string,
  request: ReceiptRequestKey,
  scope: string = PURCHASE_RECEIPT_IDEMPOTENCY_SCOPE,
): Promise<boolean> {
  const where = {
    tenant_id: tenantId,
    scope,
    key: parseIdempotencyKey(request.key),
  };
  const requestHash = hashIdempotencyBody({
    orderId: resourceId,
    content: request.content,
  });
  await tx.httpIdempotencyKey.deleteMany({
    where: { ...where, expires_at: { lt: new Date() } },
  });
  const { count } = await tx.httpIdempotencyKey.createMany({
    data: [
      {
        ...where,
        request_hash: requestHash,
        resource_id: resourceId,
        expires_at: new Date(Date.now() + TTL_MS),
      },
    ],
    skipDuplicates: true,
  });
  if (count === 1) return true;
  const stored = await tx.httpIdempotencyKey.findFirst({ where });
  if (stored?.request_hash !== requestHash) {
    throw new UnprocessableEntityException({
      code: 'IDEMPOTENCY_KEY_REUSED',
      message:
        'This Idempotency-Key was already used with a different request body.',
    });
  }
  return false;
}
