import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaymentStatus, Prisma } from '@prisma/client';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';

/** AUT-3327: a payment day older than this is asked back before it is booked. */
export const PAYMENT_DATE_MAX_AGE_DAYS = 60;

export const PAYMENT_CONFIRMATION_REQUIRED = 'PAYMENT_CONFIRMATION_REQUIRED';

export type PaymentWarning =
  | { kind: 'BEFORE_INVOICE_DATE'; invoiceDate: string }
  | { kind: 'OLD_DATE' }
  | { kind: 'RECEIPT_NUMBER_USED'; invoiceId: string; invoiceNumber: string };

/** 400 that names the field, so the form can mark it. */
export function paymentFieldError(
  code: string,
  field: 'bookingDate' | 'externalReceiptDate' | 'externalReceiptNumber',
  message: string,
): BadRequestException {
  return new BadRequestException({
    code,
    field_issues: [{ field, code }],
    message,
  });
}

/** Both days are `YYYY-MM-DD`; `day` may carry a time, which is ignored. */
export function paymentDateWarnings(
  day: string,
  invoiceDay: Date,
  today: string = viennaToday(),
): PaymentWarning[] {
  const paidOn = day.slice(0, 10);
  const invoiceDate = invoiceDay.toISOString().slice(0, 10);
  const oldest = new Date(`${today}T00:00:00.000Z`);
  oldest.setUTCDate(oldest.getUTCDate() - PAYMENT_DATE_MAX_AGE_DAYS);
  const warnings: PaymentWarning[] = [];
  if (paidOn < invoiceDate) {
    warnings.push({ kind: 'BEFORE_INVOICE_DATE', invoiceDate });
  }
  if (paidOn < oldest.toISOString().slice(0, 10)) {
    warnings.push({ kind: 'OLD_DATE' });
  }
  return warnings;
}

/** Other invoices of the same site that already carry this external receipt number. */
export async function receiptNumberWarnings(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; siteId: string; invoiceId: string },
  receiptNumber: string,
): Promise<PaymentWarning[]> {
  const uses = await tx.payment.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      invoice_id: { not: scope.invoiceId },
      status: { not: PaymentStatus.REVERSED },
      external_receipt_number: { equals: receiptNumber, mode: 'insensitive' },
    },
    distinct: ['invoice_id'],
    orderBy: { createdAt: 'desc' },
    take: 3,
    select: { invoice_id: true, invoice: { select: { invoice_number: true } } },
  });
  return uses.map((use) => ({
    kind: 'RECEIPT_NUMBER_USED',
    invoiceId: use.invoice_id,
    invoiceNumber: use.invoice.invoice_number ?? '',
  }));
}

/** A warning never blocks for good: the caller books it by sending `confirmWarnings`. */
export function assertPaymentWarningsConfirmed(
  warnings: PaymentWarning[],
  confirmed: boolean | undefined,
): void {
  if (confirmed || warnings.length === 0) return;
  throw new ConflictException({
    code: PAYMENT_CONFIRMATION_REQUIRED,
    paymentWarnings: warnings,
    message: 'Confirm the unusual payment date or receipt number.',
  });
}
