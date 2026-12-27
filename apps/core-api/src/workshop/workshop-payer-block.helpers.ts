import { BadRequestException } from '@nestjs/common';
import { AuditLogAction, type Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import type { CustomerBlockOverrideDto } from '../common/dto/customer-block-override.dto.js';
import {
  hasBlockException,
  loadOrderBlockExceptions,
} from '../customer/customer-block-exception.helpers.js';
import {
  assertValidCustomerBlockOverrideRequest,
  isCustomerBlockedForAction,
} from '../customer/customer-block.helpers.js';

type Db = Pick<Prisma.TransactionClient, 'customer' | 'auditLog'>;

export interface PayerBlockUser {
  role?: string | null;
  userId?: string | null;
}

export interface PayerBlockCheck {
  db: Db;
  tenantId: string;
  payerId: string | null | undefined;
  /**
   * The ordering customer where their block is checked on its own (create and check-in). Left out on an order update,
   * which has no such check.
   */
  customerId?: string | null;
  /** An order that already exists: an exception recorded for it is not asked again. */
  orderId?: string;
  override?: CustomerBlockOverrideDto;
  /** What the exception is logged on; a workshop order unless said otherwise. */
  entityType?: 'WorkshopOrder' | 'SalesOrder';
  /** Only called when the payer is blocked. */
  getUser?: () => PayerBlockUser | undefined;
}

export type RecordPayerException = (params: {
  orderId: string;
  auditService?: AuditService;
  tx?: Prisma.TransactionClient;
  action?: AuditLogAction;
}) => Promise<void>;

const noException: RecordPayerException = () => Promise.resolve();

async function findBlockedPayer(check: PayerBlockCheck) {
  if (!check.payerId || check.payerId === check.customerId) {
    return null;
  }
  const payer = await check.db.customer.findFirst({
    where: { id: check.payerId, tenant_id: check.tenantId },
    select: {
      id: true,
      block_level: true,
      block_reason: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  });
  return payer && isCustomerBlockedForAction(payer.block_level, 'ORDERS')
    ? payer
    : null;
}

/**
 * AUT-4624: an order-blocked payer is refused like an order-blocked customer, with the same exception (allowed role
 * and reason). Throws, or returns what writes the exception to the audit log of the order.
 */
export async function checkPayerBlock(
  check: PayerBlockCheck,
): Promise<RecordPayerException> {
  const payer = await findBlockedPayer(check);
  if (!payer) {
    return noException;
  }
  const user = check.getUser?.();
  const overrideReason = assertValidCustomerBlockOverrideRequest({
    override: check.override,
    userRole: user?.role,
  });
  if (!overrideReason) {
    if (
      check.orderId &&
      hasBlockException(
        await loadOrderBlockExceptions(check.db, check.tenantId, check.orderId),
        payer,
      )
    ) {
      return noException;
    }
    throw new BadRequestException({
      code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
      message: 'The paying customer is blocked for new orders.',
      params: {
        name:
          payer.company_name ||
          [payer.first_name, payer.last_name].filter(Boolean).join(' '),
        blockReason: payer.block_reason ?? '',
      },
    });
  }
  return async ({ orderId, auditService, tx, action }) => {
    await auditService?.recordTenantMutation(
      {
        entityType: check.entityType ?? 'WorkshopOrder',
        entityId: orderId,
        action: action ?? AuditLogAction.UPDATE,
        actorUserId: user?.userId ?? null,
        source: 'customer_block_override',
        after: {
          customer_id: payer.id,
          block_level: payer.block_level,
          block_reason: payer.block_reason ?? null,
          override_reason: overrideReason,
        },
      },
      tx,
    );
  };
}
