import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../../common/utils/status-transition.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';

/**
 * AUT-4602: the invoice stays as issued, the trade-in part payment gets counter entries: the old one is
 * reversed and what the new value still credits is booked. An invoice it had closed opens again.
 */
export async function replaceTradeInPayment(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    invoiceId: string;
    revaluationId: string;
    userId: string | undefined;
    /** The seller's part of the new value; zero when the car is taken out. */
    credit: Prisma.Decimal;
  },
): Promise<void> {
  const offsets = {
    tenant_id: input.tenantId,
    invoice_id: input.invoiceId,
    method: PaymentMethod.TRADE_IN_OFFSET,
    status: PaymentStatus.SETTLED,
  };
  const old = await tx.payment.findFirst({ where: offsets });
  // AUT-4601: a loan at or above the value credited nothing, and a lower value still does not.
  if (!old) return;
  await tx.payment.updateMany({
    where: offsets,
    data: { status: PaymentStatus.REVERSED, reversed_at: new Date() },
  });
  if (input.credit.gt(0)) {
    const key = `trade-in-offset:${input.invoiceId}:${input.revaluationId}`;
    await tx.payment.create({
      data: {
        tenant_id: input.tenantId,
        invoice_id: input.invoiceId,
        site_id: old.site_id,
        legal_entity_id: old.legal_entity_id,
        recorded_by_user_id: input.userId,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.TRADE_IN_OFFSET,
        amount: input.credit,
        currency: old.currency,
        idempotency_key: key,
        request_hash: key,
        bank_reopen_status: old.bank_reopen_status,
      },
    });
  }
  await reopenWhenOwed(tx, input, old.bank_reopen_status);
}

async function reopenWhenOwed(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; invoiceId: string },
  reopenStatus: InvoiceStatus | null,
): Promise<void> {
  const invoice = await tx.invoice.findFirstOrThrow({
    where: { id: input.invoiceId, tenant_id: input.tenantId },
    select: { status: true, ...invoiceBalanceSelect(input.tenantId) },
  });
  if (
    invoice.status !== InvoiceStatus.PAID ||
    !computeInvoiceBalance(invoice).outstanding.gt(0)
  ) {
    return;
  }
  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: input.invoiceId,
    tenantId: input.tenantId,
    from: InvoiceStatus.PAID,
    to: reopenStatus ?? InvoiceStatus.FINALIZED,
    conflictMessage: 'Invoice was already transitioned by another request',
  });
}
