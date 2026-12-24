import { InvoiceStatus, PaymentStatus, type Prisma } from '@prisma/client';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../finance/receivables/invoice-balance.js';

/**
 * AUT-2954: a paid invoice that owes money again after the reversal goes back to the status it had
 * before it was settled, so the amount can be recorded, matched and dunned again.
 */
export async function reopenInvoiceWithOpenAmount(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
): Promise<void> {
  const invoice = await tx.invoice.findFirst({
    where: { id: invoiceId, tenant_id: tenantId },
    select: { ...invoiceBalanceSelect(tenantId), status: true },
  });
  if (invoice?.status !== InvoiceStatus.PAID) return;
  if (!computeInvoiceBalance(invoice).outstanding.gt(0)) return;
  const settling = await tx.payment.findFirst({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      status: { not: PaymentStatus.REVERSED },
      bank_reopen_status: {
        in: [InvoiceStatus.ISSUED, InvoiceStatus.FINALIZED],
      },
    },
    orderBy: { createdAt: 'desc' },
    select: { bank_reopen_status: true },
  });
  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: invoiceId,
    tenantId,
    from: InvoiceStatus.PAID,
    to: settling?.bank_reopen_status ?? InvoiceStatus.ISSUED,
    conflictMessage: 'Invoice was already transitioned by another request',
  });
}
