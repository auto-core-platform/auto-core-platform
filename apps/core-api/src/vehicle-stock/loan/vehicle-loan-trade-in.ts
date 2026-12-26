import { randomUUID } from 'node:crypto';
import {
  InvoiceStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  VehicleSaleStatus,
} from '@prisma/client';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../../common/utils/status-transition.js';
import { lockFinanceSettingsAndAssertOpen } from '../../finance/fiscal-lock.helpers.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../finance/receivables/invoice-balance.js';

/**
 * AUT-4601: a trade-in credits only the seller's part on the sale invoice. When the loan changes after
 * the invoice was written, the old part payment is reversed and the new one booked, so the history
 * stays. A draft sale needs nothing: finalize reads the loan.
 */
export async function resettleTradeInCredit(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    purchaseId: string;
    /** A sale with a trade-in stays on the purchase's site: it cannot be retargeted. */
    siteId: string;
    credit: Prisma.Decimal;
    userId: string | null;
    now: Date;
  },
): Promise<void> {
  const { tenantId, credit, now } = input;
  const sale = await tx.vehicleSale.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: input.siteId,
      trade_in_purchase_id: input.purchaseId,
      status: {
        in: [VehicleSaleStatus.INVOICED, VehicleSaleStatus.REVERSED],
      },
    },
    select: {
      invoice: {
        select: {
          id: true,
          status: true,
          site_id: true,
          legal_entity_id: true,
        },
      },
    },
  });
  const invoice = sale?.invoice;
  if (!invoice || invoice.status === InvoiceStatus.CANCELLED) return;
  const where = {
    tenant_id: tenantId,
    invoice_id: invoice.id,
    method: PaymentMethod.TRADE_IN_OFFSET,
    status: PaymentStatus.SETTLED,
  };
  const current = await tx.payment.findFirst({ where });
  if (credit.equals(current?.amount ?? 0)) return;
  await lockFinanceSettingsAndAssertOpen(
    tx,
    tenantId,
    now,
    invoice.legal_entity_id,
  );
  await tx.payment.updateMany({
    where,
    data: { status: PaymentStatus.REVERSED, reversed_at: now },
  });
  if (credit.gt(0)) {
    const key = `trade-in-offset:${invoice.id}:${randomUUID()}`;
    await tx.payment.create({
      data: {
        tenant_id: tenantId,
        invoice_id: invoice.id,
        site_id: invoice.site_id!,
        legal_entity_id: invoice.legal_entity_id!,
        recorded_by_user_id: input.userId,
        status: PaymentStatus.SETTLED,
        method: PaymentMethod.TRADE_IN_OFFSET,
        amount: credit,
        currency: 'EUR',
        idempotency_key: key,
        request_hash: key,
        bank_reopen_status: InvoiceStatus.FINALIZED,
      },
    });
  }
  await alignInvoiceStatus(tx, tenantId, invoice, current?.bank_reopen_status);
}

/** PAID when nothing is left, open again when the new credit leaves a rest. */
async function alignInvoiceStatus(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoice: { id: string; status: InvoiceStatus },
  reopenStatus: InvoiceStatus | null | undefined,
): Promise<void> {
  const fresh = await tx.invoice.findFirstOrThrow({
    where: { id: invoice.id, tenant_id: tenantId },
    select: invoiceBalanceSelect(tenantId),
  });
  const paid = !computeInvoiceBalance(fresh).outstanding.gt(0);
  if (paid === (invoice.status === InvoiceStatus.PAID)) return;
  await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
    id: invoice.id,
    tenantId,
    from: invoice.status,
    to: paid ? InvoiceStatus.PAID : (reopenStatus ?? InvoiceStatus.FINALIZED),
    conflictMessage: 'Invoice was already transitioned by another request',
  });
}
