import type { Prisma } from '@prisma/client';
import type { CustomerBlockOverrideDto } from '../common/dto/customer-block-override.dto.js';
import {
  isCustomerBlockedForAction,
  type CustomerBlockSubject,
} from './customer-block.helpers.js';

const OVERRIDE_SOURCE = 'customer_block_override';

export interface BlockException {
  customerId: string;
  blockReason: string | null;
}

type AuditReader = Pick<Prisma.TransactionClient, 'auditLog'>;

/**
 * AUT-4624: the block exceptions given for a workshop order, read from the audit log. An exception counts for this
 * order only, and for the block it was given for.
 */
export async function loadOrderBlockExceptions(
  db: AuditReader,
  tenantId: string,
  orderId: string,
): Promise<BlockException[]> {
  const rows = await db.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: orderId,
      source: OVERRIDE_SOURCE,
    },
    select: { after: true },
  });
  return rows.map((row) => {
    const after = row.after as {
      customer_id: string;
      block_reason: string | null;
    };
    return { customerId: after.customer_id, blockReason: after.block_reason };
  });
}

export function hasBlockException(
  exceptions: BlockException[],
  customer: CustomerBlockSubject,
): boolean {
  return exceptions.some(
    (exception) =>
      exception.customerId === customer.id &&
      exception.blockReason === (customer.block_reason ?? null),
  );
}

/**
 * AUT-4624: the invoice is not refused again for the block the order was allowed despite. An override sent with the
 * invoice still goes through the normal role and reason check.
 */
export async function isBlockExceptedForOrder(
  db: AuditReader,
  tenantId: string,
  orderId: string,
  customer: CustomerBlockSubject,
  override: CustomerBlockOverrideDto | undefined,
): Promise<boolean> {
  if (
    override?.overrideCustomerBlock ||
    override?.blockOverrideReason !== undefined ||
    !isCustomerBlockedForAction(customer.block_level, 'INVOICING')
  ) {
    return false;
  }
  return hasBlockException(
    await loadOrderBlockExceptions(db, tenantId, orderId),
    customer,
  );
}

/** The order's customer and payer whose current block already has an exception on this order. */
export async function loadExceptedCustomerIds(
  db: AuditReader,
  tenantId: string,
  order: {
    id: string;
    customer?: CustomerBlockSubject | null;
    bill_to_customer?: CustomerBlockSubject | null;
  },
): Promise<string[]> {
  const blocked = [order.customer, order.bill_to_customer].filter(
    (customer): customer is CustomerBlockSubject =>
      !!customer &&
      isCustomerBlockedForAction(customer.block_level, 'INVOICING'),
  );
  if (blocked.length === 0) {
    return [];
  }
  const exceptions = await loadOrderBlockExceptions(db, tenantId, order.id);
  return blocked
    .filter((customer) => hasBlockException(exceptions, customer))
    .map((customer) => customer.id);
}
