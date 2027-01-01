import { InvoiceStatus, PaymentStatus, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from './invoice-balance.js';
import { loadInvoiceSettlements } from './invoice-settlements.js';
import {
  addDays,
  bucketDueDayRange,
  bucketForDaysOverdue,
  daysOverdue,
  type ReceivableBucket,
} from './receivables-bucket.js';
import { filterByFollowUpDue } from './receivables-contacts.js';
import { filterByDunning } from './receivables-dunning.js';
import type { ReceivablesFilter } from './receivables-filter.js';
import { filterByFlag, type ReceivableFlag } from './receivables-flag.js';
import { receivableSearchMatcher } from './receivables-search.js';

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

/** Ids per `in` list when loading display data, well below the bind-parameter limit. */
const ID_CHUNK = 1000;

export type ReceivablesQueryContext = {
  tenantId: string;
  siteIds: readonly string[];
  today: string;
  filter: ReceivablesFilter;
};

/** Phase 1: what balance, filters, sorting and aggregation need. Days are `YYYY-MM-DD` Vienna calendar days. */
export type OpenBalance = {
  id: string;
  status: InvoiceStatus;
  dueDay: string;
  currency: string;
  customerId: string;
  invoiceNumber: string | null;
  gross: Prisma.Decimal;
  credited: Prisma.Decimal;
  paid: Prisma.Decimal;
  pending: Prisma.Decimal;
  outstanding: Prisma.Decimal;
  signedBalance: Prisma.Decimal;
  daysOverdue: number;
  bucket: ReceivableBucket;
};

/** Phase 2: display fields, loaded only for the rows that are returned. */
type InvoiceDisplay = {
  invoiceDay: string;
  customerName: string;
  customerType: string;
  legalEntityId: string | null;
  legalEntityName: string | null;
  siteId: string | null;
  siteName: string | null;
  lastPaymentDay: string | null;
  /** AUT-4689: the money was promised back and is still on this invoice. */
  payoutOpen: boolean;
};

export type OpenItem = OpenBalance &
  InvoiceDisplay & {
    dunning?: { level: number; blocked: boolean };
    flag?: ReceivableFlag;
  };

export type CustomerLabel = { name: string; type: string };

const utcDay = (value: Date): string => value.toISOString().slice(0, 10);
const viennaDay = (value: Date): string =>
  calendarDateInTimeZone(value, RECEIVABLES_TIME_ZONE);

const offsetFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: RECEIVABLES_TIME_ZONE,
  timeZoneName: 'longOffset',
});

/** UTC instant of 00:00 Vienna time on `day` (DST switches happen at 02:00/03:00, never at midnight). */
export function viennaMidnightUtc(day: string): Date {
  const utcMidnight = Date.parse(`${day}T00:00:00.000Z`);
  const offset =
    offsetFormat
      .formatToParts(new Date(utcMidnight))
      .find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(offset);
  const minutes = match
    ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]))
    : 0;
  return new Date(utcMidnight - minutes * 60_000);
}

const later = (a: string | null, b: string | null) =>
  a && b ? (a > b ? a : b) : (a ?? b);
const earlier = (a: string | null, b: string | null) =>
  a && b ? (a < b ? a : b) : (a ?? b);

/** Inclusive due-day range implied by dueFrom/dueTo, the bucket and overdueOnly. */
export function dueDayBounds(
  filter: ReceivablesFilter,
  today: string,
): { from: string | null; to: string | null } {
  const bucket = filter.bucket
    ? bucketDueDayRange(filter.bucket, today)
    : { from: null, to: null };
  const overdueTo = filter.overdueOnly ? addDays(today, -1) : null;
  return {
    from: later(filter.dueFrom ?? null, bucket.from),
    to: earlier(earlier(filter.dueTo ?? null, bucket.to), overdueTo),
  };
}

/** Typed Prisma filter on the invoice header, including the due-day range as exact `due_date` instants. */
function invoiceWhere(
  context: ReceivablesQueryContext,
): Prisma.InvoiceWhereInput {
  const { filter } = context;
  const { from, to } = dueDayBounds(filter, context.today);
  const dueDate: Prisma.DateTimeFilter = {
    ...(from ? { gte: viennaMidnightUtc(from) } : {}),
    ...(to ? { lt: viennaMidnightUtc(addDays(to, 1)) } : {}),
  };
  return {
    tenant_id: context.tenantId,
    status: { in: OPEN_INVOICE_STATUSES },
    site_id: filter.siteId ?? { in: [...context.siteIds] },
    ...(from || to ? { due_date: dueDate } : {}),
    ...(filter.legalEntityId ? { legal_entity_id: filter.legalEntityId } : {}),
    ...(filter.customerId ? { customer_id: filter.customerId } : {}),
    ...(filter.customerType ? { customer: { type: filter.customerType } } : {}),
  };
}

const inDayRange = (day: string, from: string | null, to: string | null) =>
  (!from || day >= from) && (!to || day <= to);

/** Filters on the computed balance; the due-day range is re-checked on the exact Vienna day. */
function balanceChecks(
  filter: ReceivablesFilter,
  today: string,
): Array<(item: OpenBalance) => boolean> {
  const { from, to } = dueDayBounds(filter, today);
  const checks: Array<(item: OpenBalance) => boolean> = [
    (item) => !item.signedBalance.isZero(),
    (item) => inDayRange(item.dueDay, from, to),
  ];
  if (filter.creditOnly) {
    checks.push((item) => item.signedBalance.lt(0));
  }
  if (filter.overdueOnly) {
    checks.push((item) => item.outstanding.gt(0));
  }
  const minOutstanding = filter.minOutstanding;
  if (minOutstanding) {
    checks.push((item) => item.outstanding.gte(minOutstanding));
  }
  return checks;
}

/**
 * Phase 1: open balances for the filter, read with typed Prisma only (AUT-65: no raw SQL).
 * Balances come from the shared `loadInvoiceSettlements` + AUT-1074 `computeInvoiceBalance`.
 */
export async function loadOpenBalances(
  prisma: PrismaService,
  context: ReceivablesQueryContext,
): Promise<OpenBalance[]> {
  const where = invoiceWhere(context);
  const [invoices, settlementsOf] = await Promise.all([
    prisma.invoice.findMany({
      where,
      select: {
        id: true,
        status: true,
        due_date: true,
        currency: true,
        customer_id: true,
        invoice_number: true,
        total_gross: true,
      },
    }),
    loadInvoiceSettlements(prisma, context.tenantId, where),
  ]);
  const checks = balanceChecks(context.filter, context.today);
  const balances: OpenBalance[] = [];
  for (const invoice of invoices) {
    const balance = computeInvoiceBalance({
      total_gross: invoice.total_gross,
      ...settlementsOf(invoice.id),
    });
    const dueDay = viennaDay(invoice.due_date);
    const overdueDays = daysOverdue(dueDay, context.today);
    const item: OpenBalance = {
      id: invoice.id,
      status: invoice.status,
      dueDay,
      currency: invoice.currency ?? 'EUR',
      customerId: invoice.customer_id,
      invoiceNumber: invoice.invoice_number,
      ...balance,
      daysOverdue: overdueDays,
      bucket: bucketForDaysOverdue(overdueDays),
    };
    if (checks.every((check) => check(item))) {
      balances.push(item);
    }
  }
  const { search } = context.filter;
  const hits = search
    ? await searchBalances(prisma, context.tenantId, balances, search)
    : balances;
  const marked = await filterByFlag(
    prisma,
    context.tenantId,
    hits,
    context.filter.flag,
    context.today,
  );
  const dunned = await filterByDunning(
    prisma,
    context.tenantId,
    marked,
    context.filter,
    context.today,
  );
  return filterByFollowUpDue(
    prisma,
    context.tenantId,
    dunned,
    context.filter.followUpDue,
    context.today,
  );
}

/** Narrows the balances to the search hits; the customer names are only loaded when searching. */
async function searchBalances(
  prisma: PrismaService,
  tenantId: string,
  balances: readonly OpenBalance[],
  search: string,
): Promise<OpenBalance[]> {
  const customers = await loadCustomerLabels(prisma, tenantId, [
    ...new Set(balances.map((balance) => balance.customerId)),
  ]);
  const matches = receivableSearchMatcher(search);
  return balances.filter((balance) =>
    matches({
      invoiceNumber: balance.invoiceNumber,
      customerName: customers.get(balance.customerId)?.name ?? '',
      outstanding: balance.outstanding,
    }),
  );
}

/**
 * Yes/no only, for roles without finance access: which of the customers have an open invoice that fell due
 * before `today`, on any site of the tenant (the counter is asked about the customer, not about its own site).
 */
export async function customerIdsWithOverdueInvoice(
  prisma: PrismaService,
  tenantId: string,
  customerIds: readonly string[],
  today: string,
): Promise<string[]> {
  const invoices = await prisma.invoice.findMany({
    where: {
      tenant_id: tenantId,
      customer_id: { in: [...customerIds] },
      // AUT-3368: unpaid counter sales are not a debt of the walk-in customer.
      customer: { is_walk_in: false },
      status: { in: OPEN_INVOICE_STATUSES },
      due_date: { lt: viennaMidnightUtc(today) },
    },
    select: { customer_id: true, ...invoiceBalanceSelect(tenantId) },
  });
  return invoices
    .filter((invoice) => computeInvoiceBalance(invoice).outstanding.gt(0))
    .map((invoice) => invoice.customer_id);
}

function chunks<T>(values: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < values.length; i += ID_CHUNK) {
    result.push(values.slice(i, i + ID_CHUNK));
  }
  return result;
}

export function customerName(customer: {
  company_name: string | null;
  first_name: string;
  last_name: string;
}): string {
  const company = customer.company_name?.trim();
  return company || `${customer.first_name} ${customer.last_name}`.trim();
}

/** Display name and type per customer id. */
export async function loadCustomerLabels(
  prisma: PrismaService,
  tenantId: string,
  customerIds: readonly string[],
): Promise<Map<string, CustomerLabel>> {
  const labels = new Map<string, CustomerLabel>();
  for (const ids of chunks(customerIds)) {
    const customers = await prisma.customer.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      select: {
        id: true,
        type: true,
        company_name: true,
        first_name: true,
        last_name: true,
      },
    });
    for (const customer of customers) {
      labels.set(customer.id, {
        name: customerName(customer),
        type: customer.type,
      });
    }
  }
  return labels;
}

export type PaymentDaySource = {
  /** AUT-4612: set only for a bank allocation re-matched while its statement day was locked. */
  booked_on: Date | null;
  bank_transaction: { booking_date: Date } | null;
  transfer_date: Date | null;
  external_receipt_date: Date | null;
  createdAt: Date;
};

export function paymentDayOf(payment: PaymentDaySource): string {
  const valueDate =
    payment.booked_on ??
    payment.bank_transaction?.booking_date ??
    payment.transfer_date ??
    payment.external_receipt_date;
  return valueDate ? utcDay(valueDate) : viennaDay(payment.createdAt);
}

/** Latest settled payment day per invoice: corrected booking day, else bank booking day, else manual transfer date, else external receipt day, else the Vienna day it was recorded. */
async function lastPaymentDays(
  prisma: PrismaService,
  tenantId: string,
  invoiceIds: readonly string[],
): Promise<Map<string, string>> {
  const latest = new Map<string, string>();
  for (const ids of chunks(invoiceIds)) {
    const payments = await prisma.payment.findMany({
      where: {
        tenant_id: tenantId,
        invoice_id: { in: ids },
        status: { in: SETTLED_PAYMENT_STATUSES },
      },
      select: {
        invoice_id: true,
        external_receipt_date: true,
        transfer_date: true,
        createdAt: true,
        booked_on: true,
        bank_transaction: { select: { booking_date: true } },
      },
    });
    for (const payment of payments) {
      const paymentDay = paymentDayOf(payment);
      const current = latest.get(payment.invoice_id);
      if (!current || paymentDay > current) {
        latest.set(payment.invoice_id, paymentDay);
      }
    }
  }
  return latest;
}

async function invoicesAwaitingPayout(
  prisma: PrismaService,
  tenantId: string,
  invoiceIds: readonly string[],
): Promise<Set<string>> {
  const found = new Set<string>();
  for (const ids of chunks(invoiceIds)) {
    const rows = await prisma.invoiceDownPayment.findMany({
      where: {
        tenant_id: tenantId,
        invoice_id: { in: ids },
        payout_requested_at: { not: null },
      },
      select: { invoice_id: true },
    });
    for (const row of rows) found.add(row.invoice_id);
  }
  return found;
}

/** Phase 2: adds the display fields to the rows that are actually returned, in their order. */
export async function withDisplay(
  prisma: PrismaService,
  tenantId: string,
  balances: readonly OpenBalance[],
): Promise<OpenItem[]> {
  const ids = balances.map((balance) => balance.id);
  const headers = new Map<
    string,
    Omit<
      InvoiceDisplay,
      'customerName' | 'customerType' | 'lastPaymentDay' | 'payoutOpen'
    >
  >();
  for (const chunk of chunks(ids)) {
    const invoices = await prisma.invoice.findMany({
      where: { tenant_id: tenantId, id: { in: chunk } },
      select: {
        id: true,
        date_day: true,
        legal_entity_id: true,
        site_id: true,
        site: { select: { name: true } },
        legal_entity: { select: { name: true } },
      },
    });
    for (const invoice of invoices) {
      headers.set(invoice.id, {
        invoiceDay: utcDay(invoice.date_day),
        legalEntityId: invoice.legal_entity_id,
        legalEntityName: invoice.legal_entity?.name ?? null,
        siteId: invoice.site_id,
        siteName: invoice.site?.name ?? null,
      });
    }
  }
  const [customers, lastPayments, awaitingPayout] = await Promise.all([
    loadCustomerLabels(prisma, tenantId, [
      ...new Set(balances.map((balance) => balance.customerId)),
    ]),
    lastPaymentDays(prisma, tenantId, ids),
    invoicesAwaitingPayout(prisma, tenantId, ids),
  ]);
  return balances.map((balance) => {
    const header = headers.get(balance.id)!;
    const customer = customers.get(balance.customerId)!;
    return {
      ...balance,
      ...header,
      customerName: customer.name,
      customerType: customer.type,
      lastPaymentDay: lastPayments.get(balance.id) ?? null,
      // A payout or offset uses the credit up, which closes it by itself.
      payoutOpen: awaitingPayout.has(balance.id) && balance.signedBalance.lt(0),
    };
  });
}
