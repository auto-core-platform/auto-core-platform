import { PaymentMethod, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  journalEntries,
  type JournalEntry,
} from '../payment-journal/payment-journal-entries.js';
import { loadJournalSources } from '../payment-journal/payment-journal-queries.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { parseAllocation } from './accounting-export-booking-rows.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type {
  AccountingExportBlockerCode,
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';

/**
 * AUT-4531: customer bank payments, refunds and offsets as bookings of the customer account against the bank or a
 * transit account, with the invoice number as reference. Every payment row and every reversal is written once. Cash
 * and card belong to the register closing; trade-ins and vehicle purchase offsets are booked elsewhere.
 */

type CustomerPaymentKind =
  'CUSTOMER_PAYMENT' | 'CUSTOMER_REFUND' | 'CUSTOMER_OFFSET';

const KIND_BY_METHOD: Partial<Record<PaymentMethod, CustomerPaymentKind>> = {
  [PaymentMethod.BANK_TRANSFER]: 'CUSTOMER_PAYMENT',
  [PaymentMethod.CREDIT_REFUND]: 'CUSTOMER_REFUND',
  [PaymentMethod.CREDIT_OFFSET]: 'CUSTOMER_OFFSET',
};

const BOOKING_LABEL: Record<CustomerPaymentKind, string> = {
  CUSTOMER_PAYMENT: 'Zahlung',
  CUSTOMER_REFUND: 'Auszahlung Guthaben',
  CUSTOMER_OFFSET: 'Verrechnung Guthaben',
};

const PAYMENT_SELECT = {
  id: true,
  site_id: true,
  export_booked_at: true,
  export_reversed_at: true,
  invoice: {
    select: {
      id: true,
      invoice_number: true,
      snapshot: true,
      items: { select: { id: true, accounting_snapshot: true } },
      customer: {
        select: { company_name: true, first_name: true, last_name: true },
      },
    },
  },
} satisfies Prisma.PaymentSelect;

export type ExportCustomerPayment = Prisma.PaymentGetPayload<{
  select: typeof PAYMENT_SELECT;
}>;

type PaymentEvent = { entry: JournalEntry; payment: ExportCustomerPayment };

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

async function loadPaymentEvents(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<PaymentEvent[]> {
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  const period = {
    from: isoDay(dateFrom),
    to: isoDay(dateTo),
    dateBasis: 'value' as const,
  };
  const sources = await loadJournalSources(
    prisma,
    { tenantId, legalEntityId, siteIds: sites.map((site) => site.id) },
    period,
  );
  const entries = journalEntries(sources, period).filter(
    (entry) => KIND_BY_METHOD[entry.method],
  );
  if (entries.length === 0) return [];
  const payments = await prisma.payment.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: [...new Set(entries.map((entry) => entry.paymentId))] },
    },
    select: PAYMENT_SELECT,
  });
  const byId = new Map(payments.map((payment) => [payment.id, payment]));
  return entries.flatMap((entry) => {
    const payment = byId.get(entry.paymentId);
    return payment ? [{ entry, payment }] : [];
  });
}

/** The customer account frozen on the invoice lines. */
function debtorAccountOf(invoice: ExportCustomerPayment['invoice']): string {
  const snapshotItems =
    (
      invoice.snapshot as {
        items?: { accounting_allocation?: unknown }[];
      } | null
    )?.items ?? [];
  const allocations = [
    ...invoice.items.map((item) => item.accounting_snapshot),
    ...snapshotItems.map((item) => item.accounting_allocation),
  ];
  return (
    allocations
      .map((value) => parseAllocation(value)?.debtorAccount)
      .find(Boolean) ?? ''
  );
}

type Issue = { code: AccountingExportBlockerCode; message: string };

/** The account the customer account is booked against, or why there is none. */
function contraAccount(
  kind: CustomerPaymentKind,
  rules: AccountingExportAllocationRules,
): { account: string } | { issue: Issue } {
  if (kind === 'CUSTOMER_OFFSET') {
    return rules.customerOffsetAccount
      ? { account: rules.customerOffsetAccount }
      : {
          issue: {
            code: 'CUSTOMER_OFFSET_ACCOUNT_MISSING',
            message:
              'Clearing account for credit offsets is missing in the export profile.',
          },
        };
  }
  if (!rules.customerPaymentSource) {
    return {
      issue: {
        code: 'CUSTOMER_PAYMENT_SOURCE_MISSING',
        message:
          'Choose in the export profile whether bank payments come from ACP or from the bank statement.',
      },
    };
  }
  return rules.customerPaymentAccount
    ? { account: rules.customerPaymentAccount }
    : {
        issue: {
          code: 'CUSTOMER_PAYMENT_ACCOUNT_MISSING',
          message:
            'Bank or transit account for customer payments is missing in the export profile.',
        },
      };
}

function bookingAccounts(
  kind: CustomerPaymentKind,
  invoice: ExportCustomerPayment['invoice'],
  rules: AccountingExportAllocationRules,
): { debtor: string; contra: string; issues: Issue[] } {
  const debtor = debtorAccountOf(invoice);
  const contra = contraAccount(kind, rules);
  const issues: Issue[] = 'issue' in contra ? [contra.issue] : [];
  if (!debtor || !invoice.invoice_number) {
    issues.push({
      code: 'ACCOUNTING_MAPPING_INCOMPLETE',
      message: `Invoice ${invoice.invoice_number ?? ''} has no frozen debtor account.`,
    });
  }
  return { debtor, contra: 'account' in contra ? contra.account : '', issues };
}

/** Money received credits the customer account (H); money or credit taken from it debits it (S). */
function paymentRow(
  head: Pick<AccountingExportCandidate, 'id' | 'number' | 'date'> & {
    kind: CustomerPaymentKind;
  },
  entry: JournalEntry,
  accounts: { debtor: string; contra: string },
): AccountingExportBookingRow {
  const amount = entry.amount.abs().toFixed(2);
  const storno = entry.kind === 'REVERSAL' ? 'Storno ' : '';
  return {
    documentId: head.id,
    documentKind: head.kind,
    documentNumber: head.number ?? '',
    documentDate: head.date,
    lineId: head.id,
    polarity: entry.amount.gt(0) ? 'H' : 'S',
    net: amount,
    tax: '0.00',
    taxRate: '0.00',
    gross: amount,
    debtorAccount: accounts.debtor,
    revenueAccount: accounts.contra,
    buKey: null,
    bookingText:
      `${storno}${BOOKING_LABEL[head.kind]} ${head.number ?? ''}`.slice(0, 60),
  };
}

function partyName(invoice: ExportCustomerPayment['invoice']): string {
  const customer = invoice.customer;
  return (
    customer?.company_name ||
    [customer?.first_name, customer?.last_name].filter(Boolean).join(' ')
  );
}

export function buildCustomerPaymentCandidate(
  { entry, payment }: PaymentEvent,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate | null {
  const kind = KIND_BY_METHOD[entry.method]!;
  const reversal = entry.kind === 'REVERSAL';
  const alreadyExported = Boolean(
    reversal ? payment.export_reversed_at : payment.export_booked_at,
  );
  // One event, one way: the accounting program books the bank statement itself.
  const fromStatement =
    kind !== 'CUSTOMER_OFFSET' &&
    rules.customerPaymentSource === 'BANK_STATEMENT';
  if (fromStatement && !alreadyExported) return null;

  const { invoice } = payment;
  const head = {
    id: reversal ? `${payment.id}${REVERSAL_SUFFIX}` : payment.id,
    kind,
    number: invoice.invoice_number,
    date: entry.valueDate,
  };
  const accounts = bookingAccounts(kind, invoice, rules);
  // What an earlier run wrote is never written again, so later settings cannot block it.
  const issues = alreadyExported ? [] : accounts.issues;
  return {
    ...head,
    siteId: payment.site_id,
    invoiceId: invoice.id,
    snapshotHash: computeSnapshotHash({
      id: head.id,
      date: head.date,
      amount: entry.amount.toFixed(2),
      invoice: head.number,
    }),
    rows: issues.length > 0 ? [] : [paymentRow(head, entry, accounts)],
    blockers: issues.map((issue) => ({
      ...issue,
      documentId: head.id,
      documentKind: kind,
      documentNumber: head.number,
    })),
    partyName: partyName(invoice),
    grossTotal: entry.amount.toFixed(2),
    ...(alreadyExported ? { alreadyExported: true } : {}),
  };
}

export async function loadCustomerPaymentCandidates(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  rules: AccountingExportAllocationRules,
): Promise<AccountingExportCandidate[]> {
  const events = await loadPaymentEvents(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
  );
  return events.flatMap(
    (event) => buildCustomerPaymentCandidate(event, rules) ?? [],
  );
}

/** Site ids of the entity's customer payment bookings in the period (export scope check). */
export async function listCustomerPaymentSiteIds(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<string[]> {
  const events = await loadPaymentEvents(
    prisma,
    tenantId,
    legalEntityId,
    dateFrom,
    dateTo,
  );
  return events.map((event) => event.payment.site_id);
}

/** Marks what a run wrote, so it is never written again; `false` when another run claimed one first. */
export async function markCustomerPaymentsExported(
  tx: Prisma.TransactionClient,
  tenantId: string,
  candidates: readonly AccountingExportCandidate[],
  exportedAt: Date,
): Promise<boolean> {
  const kinds: readonly string[] = Object.values(KIND_BY_METHOD);
  const written = candidates.filter(
    (candidate) => kinds.includes(candidate.kind) && candidate.rows.length > 0,
  );
  for (const [field, reversal] of [
    ['export_booked_at', false],
    ['export_reversed_at', true],
  ] as const) {
    const ids = written
      .filter((c) => c.id.endsWith(REVERSAL_SUFFIX) === reversal)
      .map((c) => c.id.replace(REVERSAL_SUFFIX, ''));
    if (ids.length === 0) continue;
    const updated = await tx.payment.updateMany({
      where: { tenant_id: tenantId, id: { in: ids }, [field]: null },
      data: { [field]: exportedAt },
    });
    if (updated.count !== ids.length) return false;
  }
  return true;
}

/** Signed amounts of the run history: a reversal shows the opposite sign of its payment. */
export async function loadCustomerPaymentAmounts(
  prisma: PrismaService,
  tenantId: string,
  manifestIds: readonly string[],
): Promise<[string, string][]> {
  if (manifestIds.length === 0) return [];
  const rows = await prisma.payment.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: manifestIds.map((id) => id.replace(REVERSAL_SUFFIX, '')) },
    },
    select: { id: true, amount: true },
  });
  const amounts = new Map(rows.map((row) => [row.id, row.amount]));
  return manifestIds.flatMap((manifestId) => {
    const amount = amounts.get(manifestId.replace(REVERSAL_SUFFIX, ''));
    if (!amount) return [];
    const signed = manifestId.endsWith(REVERSAL_SUFFIX) ? amount.neg() : amount;
    return [[manifestId, signed.toFixed(2)]];
  });
}
