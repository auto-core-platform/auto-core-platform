import { ConflictException } from '@nestjs/common';
import { findErasedCustomerIds } from '../audit/audit-erased-customers.js';
import type { PrismaService } from '../prisma/prisma.service.js';

export const CUSTOMER_ERASED_CODE = 'CUSTOMER_ERASED';

/**
 * AUT-4698: an erased record (GDPR Art. 17) is read-only on every path; a returning person is a new customer.
 * Call it inside the write's transaction, after the row lock, where the path has one.
 */
export async function assertCustomerNotErased(
  client: Pick<PrismaService, 'auditLog'>,
  tenantId: string,
  customerId: string,
): Promise<void> {
  const erased = await findErasedCustomerIds(client, tenantId, [customerId]);
  if (erased.has(customerId)) {
    throw new ConflictException({
      code: CUSTOMER_ERASED_CODE,
      message: 'This customer was erased and cannot be changed.',
    });
  }
}

/** The rows that are not erased records, for matching a returning person. */
export async function withoutErasedCustomers<T extends { id: string }>(
  client: Pick<PrismaService, 'auditLog'>,
  tenantId: string,
  rows: T[],
): Promise<T[]> {
  const erased = await findErasedCustomerIds(
    client,
    tenantId,
    rows.map((row) => row.id),
  );
  return rows.filter((row) => !erased.has(row.id));
}
