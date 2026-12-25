import { randomUUID, createHash } from 'node:crypto';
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
import type { PrismaService } from '../../prisma/prisma.service.js';
import { SETTLEABLE_INVOICE_STATUSES } from '../../settlement/settlement.constants.js';
import { hasUnfinishedPayment } from '../../settlement/settlement-provider.helpers.js';
import {
  VEHICLE_PAYABLE_ERROR_CODES,
  rejectPayment,
} from './vehicle-payable.helpers.js';

type Db = Prisma.TransactionClient | PrismaService;

export type OffsetScope = {
  tenantId: string;
  siteIds: string[];
  customerId: string;
  legalEntityId: string;
};

function invoiceSelect(tenantId: string) {
  return {
    ...invoiceBalanceSelect(tenantId),
    id: true,
    status: true,
    site_id: true,
    invoice_number: true,
  } satisfies Prisma.InvoiceSelect;
}

function openInvoiceWhere(scope: OffsetScope): Prisma.InvoiceWhereInput {
  return {
    tenant_id: scope.tenantId,
    site_id: { in: scope.siteIds },
    customer_id: scope.customerId,
    legal_entity_id: scope.legalEntityId,
    status: { in: [...SETTLEABLE_INVOICE_STATUSES] as InvoiceStatus[] },
  };
}

/** Open invoices of the seller at the same company that a private purchase can be set against. */
export async function listOffsetInvoices(db: Db, scope: OffsetScope) {
  const invoices = await db.invoice.findMany({
    where: openInvoiceWhere(scope),
    select: invoiceSelect(scope.tenantId),
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
    take: 100,
  });
  return invoices.flatMap((invoice) => {
    const balance = computeInvoiceBalance(invoice);
    if (!balance.outstanding.gt(0) || balance.pending.gt(0)) return [];
    return [
      {
        id: invoice.id,
        invoice_number: invoice.invoice_number,
        outstanding: balance.outstanding.toFixed(2),
      },
    ];
  });
}

function invalidTarget(): never {
  rejectPayment(
    VEHICLE_PAYABLE_ERROR_CODES.OFFSET_TARGET_INVALID,
    'This invoice cannot be offset.',
  );
}

/** Books the offset on the invoice and closes it when nothing is left; returns the payment row's id. */
export async function bookInvoiceOffset(
  tx: Prisma.TransactionClient,
  scope: OffsetScope,
  input: {
    invoiceId: string;
    amount: Prisma.Decimal;
    paidAt: Date;
    userId: string | null;
    purchaseNumber: string;
  },
): Promise<string> {
  const invoice = await tx.invoice.findFirst({
    where: { ...openInvoiceWhere(scope), id: input.invoiceId },
    select: invoiceSelect(scope.tenantId),
  });
  if (!invoice?.site_id) invalidTarget();
  const balance = computeInvoiceBalance(invoice);
  if (
    balance.pending.gt(0) ||
    input.amount.gt(balance.outstanding) ||
    (await hasUnfinishedPayment(tx, scope.tenantId, invoice.id))
  ) {
    invalidTarget();
  }
  const key = randomUUID();
  const payment = await tx.payment.create({
    data: {
      tenant_id: scope.tenantId,
      invoice_id: invoice.id,
      site_id: invoice.site_id,
      legal_entity_id: scope.legalEntityId,
      recorded_by_user_id: input.userId,
      status: PaymentStatus.SETTLED,
      method: PaymentMethod.PURCHASE_OFFSET,
      amount: input.amount,
      currency: 'EUR',
      idempotency_key: key,
      request_hash: createHash('sha256').update(key).digest('hex'),
      transfer_date: input.paidAt,
      transfer_reference: input.purchaseNumber,
      bank_reopen_status: invoice.status,
    },
  });
  if (balance.outstanding.minus(input.amount).lte(0)) {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
      id: invoice.id,
      tenantId: scope.tenantId,
      from: invoice.status,
      to: InvoiceStatus.PAID,
      conflictMessage: 'Invoice was already transitioned by another request',
    });
  }
  return payment.id;
}

/** Undoes an offset on the invoice side; an invoice it had closed opens again. */
export async function reverseInvoiceOffset(
  tx: Prisma.TransactionClient,
  tenantId: string,
  paymentId: string,
  reason: string,
  now: Date,
): Promise<void> {
  const payment = await tx.payment.findFirstOrThrow({
    where: { id: paymentId, tenant_id: tenantId },
  });
  await tx.payment.updateMany({
    where: {
      id: paymentId,
      tenant_id: tenantId,
      status: PaymentStatus.SETTLED,
    },
    data: {
      status: PaymentStatus.REVERSED,
      reversal_reason: reason,
      reversed_at: now,
    },
  });
  const invoice = await tx.invoice.findFirstOrThrow({
    where: { id: payment.invoice_id, tenant_id: tenantId },
    select: invoiceSelect(tenantId),
  });
  if (
    invoice.status === InvoiceStatus.PAID &&
    computeInvoiceBalance(invoice).outstanding.gt(0)
  ) {
    await guardedStatusUpdate(bindStatusUpdateMany(tx.invoice), {
      id: invoice.id,
      tenantId,
      from: InvoiceStatus.PAID,
      to: payment.bank_reopen_status ?? InvoiceStatus.ISSUED,
      conflictMessage: 'Invoice was already transitioned by another request',
    });
  }
}
