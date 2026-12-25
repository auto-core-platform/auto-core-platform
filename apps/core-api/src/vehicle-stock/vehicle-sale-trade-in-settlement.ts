import { InvoiceStatus, PaymentMethod, PaymentStatus } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';

/**
 * Books the trade-in car as a settled part payment of the sale invoice (AUT-3583): the invoice keeps the
 * full sale price and only its open amount drops. With nothing left to pay the invoice is PAID.
 * Returns the invoice status afterwards.
 */
export async function settleWithTradeIn(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    invoiceId: string;
    ownership: { siteId: string; legalEntityId: string };
    recordedByUserId: string | undefined;
    allowance: Prisma.Decimal;
    amountDue: Prisma.Decimal;
  },
): Promise<InvoiceStatus> {
  const key = `trade-in-offset:${input.invoiceId}`;
  await tx.payment.create({
    data: {
      tenant_id: input.tenantId,
      invoice_id: input.invoiceId,
      site_id: input.ownership.siteId,
      legal_entity_id: input.ownership.legalEntityId,
      recorded_by_user_id: input.recordedByUserId,
      status: PaymentStatus.SETTLED,
      method: PaymentMethod.TRADE_IN_OFFSET,
      amount: input.allowance,
      currency: 'EUR',
      idempotency_key: key,
      request_hash: key,
      // A credit note reversal that reopens a PAID invoice goes back to this status.
      bank_reopen_status: InvoiceStatus.FINALIZED,
    },
  });
  if (!input.amountDue.isZero()) return InvoiceStatus.FINALIZED;
  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: input.invoiceId,
    tenantId: input.tenantId,
    from: InvoiceStatus.FINALIZED,
    to: InvoiceStatus.PAID,
    conflictMessage: 'Invoice was already transitioned by another request',
  });
  return InvoiceStatus.PAID;
}
