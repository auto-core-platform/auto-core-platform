import {
  FiscalReceiptState,
  FiscalReceiptType,
  Prisma,
  type PaymentMethod,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { addDays } from '../receivables/receivables-bucket.js';
import {
  JOURNAL_STATUSES,
  type JournalPeriod,
  type JournalSource,
} from './payment-journal-entries.js';

export type JournalScope = {
  tenantId: string;
  siteIds: string[];
  legalEntityId?: string;
  method?: PaymentMethod;
  invoiceIds?: string[];
};

const utcMidnight = (day: string) => new Date(`${day}T00:00:00.000Z`);

/**
 * A superset of the payments that can show up in the period under either date basis (the exact day is decided in
 * `journalEntries`). Instants get one day of slack for the Vienna offset. `updatedAt` is never before a reversal.
 */
function periodWhere(period: JournalPeriod): Prisma.PaymentWhereInput[] {
  const days = {
    gte: utcMidnight(period.from),
    lte: utcMidnight(period.to),
  };
  const fromInstant = utcMidnight(addDays(period.from, -1));
  return [
    { createdAt: { gte: fromInstant, lt: utcMidnight(addDays(period.to, 2)) } },
    { transfer_date: days },
    { external_receipt_date: days },
    { bank_transaction: { booking_date: days } },
    { booked_on: days },
    { reversed_on: days },
    { status: 'REVERSED', updatedAt: { gte: fromInstant } },
  ];
}

export function loadJournalSources(
  prisma: PrismaService,
  scope: JournalScope,
  period: JournalPeriod,
  take?: number,
): Promise<JournalSource[]> {
  return prisma.payment.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: { in: scope.siteIds },
      status: { in: [...JOURNAL_STATUSES] },
      ...(scope.method ? { method: scope.method } : {}),
      ...(scope.legalEntityId ? { legal_entity_id: scope.legalEntityId } : {}),
      ...(scope.invoiceIds ? { invoice_id: { in: scope.invoiceIds } } : {}),
      OR: periodWhere(period),
    },
    select: {
      id: true,
      status: true,
      method: true,
      amount: true,
      currency: true,
      createdAt: true,
      updatedAt: true,
      transfer_date: true,
      external_receipt_date: true,
      reversed_at: true,
      bank_reversed_at: true,
      reversed_on: true,
      booked_on: true,
      bank_transaction: { select: { booking_date: true } },
      fiscal_receipts: {
        where: {
          tenant_id: scope.tenantId,
          receipt_type: FiscalReceiptType.CANCELLATION,
          state: FiscalReceiptState.SIGNED,
        },
        select: { createdAt: true },
        take: 1,
      },
    },
    take,
  });
}

function detailSelect(tenantId: string) {
  return {
    id: true,
    status: true,
    site_id: true,
    transfer_reference: true,
    external_receipt_number: true,
    payout_way: true,
    bank_transaction: { select: { reference_text: true } },
    fiscal_receipts: {
      where: {
        tenant_id: tenantId,
        receipt_type: FiscalReceiptType.NORMAL,
        state: FiscalReceiptState.SIGNED,
      },
      select: { response_body: true },
      take: 1,
    },
    recorded_by_user: {
      select: { firstName: true, lastName: true, email: true },
    },
    site: { select: { name: true } },
    invoice: {
      select: {
        id: true,
        invoice_number: true,
        customer: {
          select: { company_name: true, first_name: true, last_name: true },
        },
      },
    },
  } satisfies Prisma.PaymentSelect;
}

export type JournalDetail = Prisma.PaymentGetPayload<{
  select: ReturnType<typeof detailSelect>;
}>;

const CHUNK = 1000;

export async function loadJournalDetails(
  prisma: PrismaService,
  tenantId: string,
  paymentIds: readonly string[],
): Promise<Map<string, JournalDetail>> {
  const ids = [...new Set(paymentIds)];
  const details = new Map<string, JournalDetail>();
  for (let start = 0; start < ids.length; start += CHUNK) {
    const rows = await prisma.payment.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: ids.slice(start, start + CHUNK) },
      },
      select: detailSelect(tenantId),
    });
    for (const row of rows) details.set(row.id, row);
  }
  return details;
}
