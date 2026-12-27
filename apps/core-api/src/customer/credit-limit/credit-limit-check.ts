import {
  orderPayerOf,
  orderPayerRecordOf,
} from '../../invoices/payer/order-payer.js';
import { ConflictException } from '@nestjs/common';
import { AuditLogAction, Prisma, SalesOrderStatus } from '@prisma/client';
import type { AuditService } from '../../audit/audit.service.js';
import { salesOrderTotals } from '../../sales/helpers/sales-order-invoice.helpers.js';
import { loadCreditUsedAmount } from './credit-used-amount.js';

const CREDIT_LIMIT_EXCEEDED_CODE = 'CUSTOMER_CREDIT_LIMIT_EXCEEDED';
const CREDIT_LIMIT_AUDIT_SOURCE = 'credit_limit_override';

/** Confirming is the order, completing is the handover of the goods. */
const CREDIT_LIMIT_STEPS = new Set<SalesOrderStatus>([
  SalesOrderStatus.CONFIRMED,
  SalesOrderStatus.COMPLETED,
]);

/** What a sales order goes above the credit limit of its payer by; `null` while it fits or has no limit. */
export async function loadSalesOrderCreditExcess(
  tx: Prisma.TransactionClient,
  tenantId: string,
  salesOrderId: string,
) {
  const order = await tx.salesOrder.findFirstOrThrow({
    where: { id: salesOrderId, tenant_id: tenantId },
    select: {
      items: true,
      customer_id: true,
      bill_to_customer_id: true,
      customer: { select: { credit_limit: true } },
      bill_to_customer: { select: { credit_limit: true } },
      loaner_fee_booking: { select: { fee_unit_price_cents: true } },
    },
  });
  // AUT-3337: the limit of who pays.
  const payerId = orderPayerOf(order).customerId;
  const limit = orderPayerRecordOf(order).credit_limit;
  if (limit === null) return null;

  const document = salesOrderTotals(
    order.items,
    order.loaner_fee_booking?.fee_unit_price_cents,
  ).totalGross;
  const used = await loadCreditUsedAmount(tx, {
    tenantId,
    payerId,
    excludeSalesOrderId: salesOrderId,
  });
  if (used.plus(document).lte(limit)) return null;

  return {
    payerId,
    amounts: {
      limit: limit.toFixed(2),
      used: used.toFixed(2),
      documentAmount: document.toFixed(2),
    },
  };
}

/**
 * AUT-4520: a warning, not a block. Above the limit of the payer the step needs a reason, which is logged; the
 * manual customer block stays the hard stop. Runs inside the order transaction, after the order was written.
 */
export async function assertSalesOrderCreditAcknowledged(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  salesOrderId: string;
  nextStatus: SalesOrderStatus;
  reason?: string;
  actorUserId: string | null;
  auditService: AuditService;
}): Promise<void> {
  const { tx, tenantId, salesOrderId } = params;
  if (!CREDIT_LIMIT_STEPS.has(params.nextStatus)) return;

  const excess = await loadSalesOrderCreditExcess(tx, tenantId, salesOrderId);
  if (!excess) return;
  const { amounts, payerId } = excess;
  const reason = params.reason?.trim();
  if (!reason) {
    throw new ConflictException({
      code: CREDIT_LIMIT_EXCEEDED_CODE,
      message: 'The credit limit of the customer is exceeded.',
      params: { ...amounts, currency: 'EUR' },
    });
  }
  await params.auditService.recordTenantMutation(
    {
      entityType: 'SalesOrder',
      entityId: salesOrderId,
      action: AuditLogAction.UPDATE,
      actorUserId: params.actorUserId,
      source: CREDIT_LIMIT_AUDIT_SOURCE,
      after: { customer_id: payerId, ...amounts, reason },
    },
    tx,
  );
}
