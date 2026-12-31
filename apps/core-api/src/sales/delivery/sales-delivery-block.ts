import type { Prisma } from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import type { CustomerBlockOverrideDto } from '../../common/dto/customer-block-override.dto.js';
import {
  assertCustomerNotBlocked,
  type CustomerBlockSubject,
} from '../../customer/customer-block.helpers.js';

/** Sign-in id and role, as the customer block records an override. */
export interface BlockAuthUser {
  userId?: string | null;
  role?: string | null;
}

/** Recipient and ordering customers of counter deliveries; one owner override with a reason covers all of them. */
export async function assertCustomersNotBlocked(
  tx: Prisma.TransactionClient,
  params: {
    customers: readonly CustomerBlockSubject[];
    override: CustomerBlockOverrideDto;
    authUser: BlockAuthUser;
    audit: AuditService;
    target: { type: 'SalesOrder' | 'Invoice'; id: string };
  },
): Promise<void> {
  const { customers, override, authUser, audit, target } = params;
  const distinct = new Map(customers.map((row) => [row.id, row]));
  for (const customer of distinct.values()) {
    await assertCustomerNotBlocked({
      customer,
      action: 'INVOICING',
      override,
      userRole: authUser.role,
      userId: authUser.userId,
      auditService: audit,
      tx,
      targetEntityType: target.type,
      targetEntityId: target.id,
    });
  }
}
