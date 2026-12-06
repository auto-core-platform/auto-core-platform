import { InvoiceStatus, PaymentStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from './invoice-balance.js';
import {
  bucketDueDayRange,
  bucketForDaysOverdue,
  daysOverdue,
  type ReceivableBucket,
} from './receivables-bucket.js';
import type { ReceivablesFilter } from './receivables-filter.js';

const RECEIVABLES_TIME_ZONE = 'Europe/Vienna';

/** Open items: ISSUED, FINALIZED (decision 6) and PAID only as hint when the balance is not zero. */
const OPEN_INVOICE_STATUSES = [
  InvoiceStatus.ISSUED,
  InvoiceStatus.FINALIZED,
  InvoiceStatus.PAID,
];

const SETTLED_PAYMENT_STATUSES = [
  PaymentStatus.SETTLED,
  PaymentStatus.SETTLED_EXTERNAL,
];

export type ReceivablesQueryContext = {
  tenantId: string;
  siteIds: readonly string[];
  today: string;
  filter: ReceivablesFilter;
};

/** One open invoice with its AUT-1074 balance; days are `YYYY-MM-DD` Vienna calendar days. */
export type OpenItem = {
  id: string;
  invoiceNumber: string | null;
  status: InvoiceStatus;
  invoiceDay: string;
  dueDay: string;
  currency: string;
  customerId: string;
  customerName: string;
  customerType: string;
  legalEntityId: string | null;
  legalEntityName: string | null;
  siteId: string | null;
  siteName: string | null;
  gross: Prisma.Decimal;
  credited: Prisma.Decimal;
  paid: Prisma.Decimal;
  pending: Prisma.Decimal;
  outstanding: Prisma.Decimal;
  signedBalance: Prisma.Decimal;
  daysOverdue: number;
  bucket: ReceivableBucket;
  lastPaymentDay: string | null;
};

const utcDay = (value: Date): string => value.toISOString().slice(0, 10);
const viennaDay = (value: Date): string =>
  calendarDateInTimeZone(value, RECEIVABLES_TIME_ZONE);

/** Typed Prisma filter on the invoice header; the tenant extension scopes it as well. */
function invoiceWhere(
  context: ReceivablesQueryContext,
): Prisma.InvoiceWhereInput {
  const { filter } = context;
  return {
    tenant_id: context.tenantId,
    status: { in: OPEN_INVOICE_STATUSES },
    site_id: filter.siteId ?? { in: [...context.siteIds] },
    ...(filter.legalEntityId ? { legal_entity_id: filter.legalEntityId } : {}),
    ...(filter.customerId ? { customer_id: filter.customerId } : {}),
    ...(filter.customerType ? { customer: { type: filter.customerType } } : {}),
  };
}

function customerName(customer: {
  company_name: string | null;
  first_name: string;
  last_name: string;
}): string {
  const company = customer.company_name?.trim();
  return company || `${customer.first_name} ${customer.last_name}`.trim();
}

/** Latest settled payment day per invoice: bank booking day, else external receipt day, else the Vienna day it was recorded. */
async function lastPaymentDays(
  prisma: PrismaService,
  context: ReceivablesQueryContext,
): Promise<Map<string, string>> {
  const payments = await prisma.payment.findMany({
    where: {
      tenant_id: context.tenantId,
      status: { in: SETTLED_PAYMENT_STATUSES },
      invoice: invoiceWhere(context),
    },
    select: {
      invoice_id: true,
      external_receipt_date: true,
      createdAt: true,
      bank_transaction: { select: { booking_date: true } },
    },
  });
  const latest = new Map<string, string>();
  for (const payment of payments) {
    const paymentDay = payment.bank_transaction
      ? utcDay(payment.bank_transaction.booking_date)
      : payment.external_receipt_date
        ? utcDay(payment.external_receipt_date)
        : viennaDay(payment.createdAt);
    const current = latest.get(payment.invoice_id);
    if (!current || paymentDay > current) {
      latest.set(payment.invoice_id, paymentDay);
    }
  }
  return latest;
}

const inDayRange = (day: string, from?: string | null, to?: string | null) =>
  (!from || day >= from) && (!to || day <= to);

/** Balance-dependent filters, applied after `computeInvoiceBalance`. */
function balanceChecks(
  filter: ReceivablesFilter,
  today: string,
): Array<(item: OpenItem) => boolean> {
  const checks: Array<(item: OpenItem) => boolean> = [
    (item) => !item.signedBalance.isZero(),
    (item) => inDayRange(item.dueDay, filter.dueFrom, filter.dueTo),
  ];
  if (filter.overdueOnly) {
    checks.push((item) => item.dueDay < today && item.outstanding.gt(0));
  }
  if (filter.bucket) {
    const { from, to } = bucketDueDayRange(filter.bucket, today);
    checks.push((item) => inDayRange(item.dueDay, from, to));
  }
  const minOutstanding = filter.minOutstanding;
  if (minOutstanding) {
    checks.push((item) => item.outstanding.gte(minOutstanding));
  }
  return checks;
}

/**
 * Open items for the filter, read with typed Prisma only (AUT-65: no raw SQL).
 * Balances come from the shared AUT-1074 `invoiceBalanceSelect` + `computeInvoiceBalance`.
 */
export async function loadOpenItems(
  prisma: PrismaService,
  context: ReceivablesQueryContext,
): Promise<OpenItem[]> {
  const [invoices, lastPayments] = await Promise.all([
    prisma.invoice.findMany({
      where: invoiceWhere(context),
      select: {
        id: true,
        invoice_number: true,
        status: true,
        date_day: true,
        due_date: true,
        currency: true,
        customer_id: true,
        legal_entity_id: true,
        site_id: true,
        customer: {
          select: {
            type: true,
            company_name: true,
            first_name: true,
            last_name: true,
          },
        },
        site: { select: { name: true } },
        legal_entity: { select: { name: true } },
        ...invoiceBalanceSelect(context.tenantId),
      },
    }),
    lastPaymentDays(prisma, context),
  ]);

  const checks = balanceChecks(context.filter, context.today);
  const items: OpenItem[] = [];
  for (const invoice of invoices) {
    const balance = computeInvoiceBalance(invoice);
    const dueDay = viennaDay(invoice.due_date);
    const overdueDays = daysOverdue(dueDay, context.today);
    const item: OpenItem = {
      id: invoice.id,
      invoiceNumber: invoice.invoice_number,
      status: invoice.status,
      invoiceDay: utcDay(invoice.date_day),
      dueDay,
      currency: invoice.currency ?? 'EUR',
      customerId: invoice.customer_id,
      customerName: customerName(invoice.customer),
      customerType: invoice.customer.type,
      legalEntityId: invoice.legal_entity_id,
      legalEntityName: invoice.legal_entity?.name ?? null,
      siteId: invoice.site_id,
      siteName: invoice.site?.name ?? null,
      gross: balance.gross,
      credited: balance.credited,
      paid: balance.paid,
      pending: balance.pending,
      outstanding: balance.outstanding,
      signedBalance: balance.signedBalance,
      daysOverdue: overdueDays,
      bucket: bucketForDaysOverdue(overdueDays),
      lastPaymentDay: lastPayments.get(invoice.id) ?? null,
    };
    if (checks.every((check) => check(item))) {
      items.push(item);
    }
  }
  return items;
}
