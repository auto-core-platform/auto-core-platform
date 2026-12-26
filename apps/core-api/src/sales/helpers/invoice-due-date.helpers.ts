import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { paysImmediately } from '../../invoices/invoice-snapshot-v2.js';
import {
  addCalendarDays,
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from './invoice-number.helpers.js';
import { DEFAULT_INVOICE_DUE_DAYS } from './invoice-line-items.helpers.js';
import {
  INVOICE_SUPPLY_ERROR_CODES,
  parseSupplyDate,
} from './invoice-supply-dates.helpers.js';

export const INVOICE_DUE_DATE_ERROR_CODE = 'INVOICE_DUE_BEFORE_INVOICE_DATE';
const INVOICE_DUE_DATE_PAYS_IMMEDIATELY_CODE =
  'INVOICE_DUE_DATE_PAYS_IMMEDIATELY';

/** Only a draft update that names a due date needs the customer's payment mode. */
export async function draftCustomerPaysImmediately(
  db: Prisma.TransactionClient,
  tenantId: string,
  customerId: string | null,
  dueDate: string | null | undefined,
): Promise<boolean> {
  if (dueDate === undefined || !customerId) return false;
  const customer = await db.customer.findFirst({
    where: { id: customerId, tenant_id: tenantId },
    select: { payment_mode: true },
  });
  return paysImmediately(customer);
}

/** One rule for draft and issue: the due day is never before the invoice day (YYYY-MM-DD compares as text). */
export function assertDueNotBeforeInvoiceDate(
  dueDay: string,
  invoiceDay: string,
): void {
  if (dueDay < invoiceDay) {
    throw new UnprocessableEntityException({
      code: INVOICE_DUE_DATE_ERROR_CODE,
      message: 'Due date must not be before the invoice date',
    });
  }
}

/**
 * Draft header patch for the due date. `undefined` keeps the stored value, `null` resets to the
 * default term, a day is stored as set by hand.
 */
export function resolveDueDateUpdate(
  dueDate: string | null | undefined,
  invoiceDate: Date,
  timeZone = DEFAULT_INVOICE_TIME_ZONE,
  paysImmediately = false,
): { due_date?: Date; due_date_manual?: boolean } {
  if (dueDate === undefined) return {};
  const invoiceDay = calendarDateInTimeZone(invoiceDate, timeZone);
  if (dueDate === null) {
    const dueDay = addCalendarDays(
      invoiceDay,
      paysImmediately ? 0 : DEFAULT_INVOICE_DUE_DAYS,
    );
    return {
      due_date: new Date(`${dueDay}T12:00:00.000Z`),
      due_date_manual: false,
    };
  }
  const parsed = parseSupplyDate(
    dueDate,
    INVOICE_SUPPLY_ERROR_CODES.DUE_DATE_INVALID,
  );
  const dueDay = parsed.toISOString().slice(0, 10);
  assertDueNotBeforeInvoiceDate(dueDay, invoiceDay);
  // AUT-4520: a later day would grant "auf Rechnung" through the back door.
  if (paysImmediately && dueDay > invoiceDay) {
    throw new UnprocessableEntityException({
      code: INVOICE_DUE_DATE_PAYS_IMMEDIATELY_CODE,
      message: 'This customer pays immediately.',
    });
  }
  return {
    due_date: new Date(`${dueDay}T12:00:00.000Z`),
    due_date_manual: true,
  };
}
