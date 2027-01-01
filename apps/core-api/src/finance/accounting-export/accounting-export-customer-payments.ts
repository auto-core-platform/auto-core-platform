import { InvoiceStatus, PaymentMethod, type Prisma } from '@prisma/client';
import { isInvoiceSnapshotV2 } from '../../invoices/invoice-snapshot-v2.validation.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { INVOICE_ITEM_LINE_ORDER } from '../../sales/helpers/document-line-order.js';
import { orderItemsBySnapshot } from '../../sales/helpers/invoice-item-snapshot-order.js';
import {
  journalEntries,
  type JournalEntry,
} from '../payment-journal/payment-journal-entries.js';
import { findLinesWithoutAllocation } from './accounting-allocation-backfill.js';
import { loadJournalSources } from '../payment-journal/payment-journal-queries.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { parseAllocation } from './accounting-export-booking-rows.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type {
  AccountingExportBlockedLine,
  AccountingExportBlockerCode,
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';

/**
 * AUT-4531: customer bank payments, refunds and offsets as bookings of the customer account against the bank or a
 * transit account, with the invoice number as reference. Every payment row and every reversal is written once. Cash
 * and card belong to the register closing; trade-ins and vehicle purchase offsets are booked elsewhere.
 *
 * A booking belongs to its value day. When that day was already exported before the booking was recorded (a
 * reservation deposit credited at the later sale), it belongs to the day it was recorded instead.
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
  export_booked_account: true,
  export_reversed_at: true,
  invoice: {
    select: {
      id: true,
      invoice_number: true,
      status: true,
      site_id: true,
      legal_entity_id: true,
      snapshot: true,
      items: {
        select: {
          id: true,
          position: true,
          accounting_snapshot: true,
          description: true,
        },
        orderBy: [...INVOICE_ITEM_LINE_ORDER],
      },
      customer: {
        select: { company_name: true, first_name: true, last_name: true },
      },
    },
  },
} satisfies Prisma.PaymentSelect;

export type ExportCustomerPayment = Prisma.PaymentGetPayload<{
  select: typeof PAYMENT_SELECT;
}>;

type PaymentEvent = {
  entry: JournalEntry;
  payment: ExportCustomerPayment;
  day: string;
};

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

type ExportRun = {
  from: string;
  to: string;
  createdAt: Date;
  /** Set when the run was taken back (AUT-4672). */
  withdrawnAt?: Date | null;
  bankStatement: boolean;
};

async function loadExportRuns(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
): Promise<ExportRun[]> {
  const runs = await prisma.accountingExport.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
    },
    select: {
      date_from: true,
      date_to: true,
      createdAt: true,
      withdrawn_at: true,
      profile_snapshot: true,
    },
  });
  return runs.map((run) => {
    const snapshot = run.profile_snapshot as {
      serializerParams?: { customerPaymentSource?: unknown };
    } | null;
    return {
      from: isoDay(run.date_from),
      to: isoDay(run.date_to),
      createdAt: run.createdAt,
      withdrawnAt: run.withdrawn_at,
      bankStatement:
        snapshot?.serializerParams?.customerPaymentSource === 'BANK_STATEMENT',
    };
  });
}

/**
 * The day the event is booked on: its value day, or the day it was recorded when a run had already written the
 * value day by then. Runs that leave bank payments to the statement never write them, except a counter entry.
 * A run counts if it was not yet taken back when the event was recorded (AUT-4672). A later withdrawal does not move
 * the day: a down payment is delivered per invoice and day, so it would be written a second time.
 */
export function bookingDayOf(
  entry: JournalEntry,
  runs: readonly ExportRun[],
  writtenByAcp: boolean,
): string {
  const always = entry.method === PaymentMethod.CREDIT_OFFSET || writtenByAcp;
  const late = runs.some(
    (run) =>
      (always || !run.bankStatement) &&
      run.createdAt < entry.recordedAt &&
      (!run.withdrawnAt || entry.recordedAt < run.withdrawnAt) &&
      run.from <= entry.valueDate &&
      entry.valueDate <= run.to,
  );
  return late ? entry.recordedDate : entry.valueDate;
}

/** A counter entry for a booking ACP wrote: always due, on the account of that booking. */
function countersBooking(
  entry: JournalEntry,
  payment: ExportCustomerPayment,
): boolean {
  return entry.kind === 'REVERSAL' && payment.export_booked_at !== null;
}

export async function loadPaymentEvents(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
  scope: {
    includes: (method: PaymentMethod) => boolean;
    /** The caller writes these days in every run, so a late recording moves to its own day. */
    alwaysWritten?: boolean;
    invoiceIds?: string[];
  } = { includes: (method) => !!KIND_BY_METHOD[method] },
): Promise<PaymentEvent[]> {
  const sites = await prisma.site.findMany({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  const [from, to] = [isoDay(dateFrom), isoDay(dateTo)];
  // The query also returns what was recorded in the period with an earlier value day.
  const sources = await loadJournalSources(
    prisma,
    {
      tenantId,
      legalEntityId,
      siteIds: sites.map((site) => site.id),
      invoiceIds: scope.invoiceIds,
    },
    { from, to, dateBasis: 'value' },
  );
  const entries = journalEntries(sources, {
    from: '0000-01-01',
    to: '9999-12-31',
    dateBasis: 'value',
  }).filter((entry) => scope.includes(entry.method));
  if (entries.length === 0) return [];
  const [payments, runs] = await Promise.all([
    prisma.payment.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: [...new Set(entries.map((entry) => entry.paymentId))] },
        // AUT-2925: the receipt of credit without an invoice is not booked, so its offset is not either.
        customer_advance_id: null,
      },
      select: PAYMENT_SELECT,
    }),
    loadExportRuns(prisma, tenantId, legalEntityId),
  ]);
  const byId = new Map(payments.map((payment) => [payment.id, payment]));
  return entries.flatMap((entry) => {
    const payment = byId.get(entry.paymentId);
    if (!payment) return [];
    const day = bookingDayOf(
      entry,
      runs,
      scope.alwaysWritten === true || countersBooking(entry, payment),
    );
    return day >= from && day <= to ? [{ entry, payment, day }] : [];
  });
}

/** The customer account frozen on the invoice lines. */
export function debtorAccountOf(invoice: {
  snapshot: unknown;
  items: { accounting_snapshot: unknown }[];
}): string {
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

type Issue = {
  code: AccountingExportBlockerCode;
  message: string;
  line?: AccountingExportBlockedLine;
};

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

/**
 * A missing customer account: lines that can still get one are offered for repair; anything else is beyond repair,
 * so the payment is left out of the file and reported instead of blocking every later run.
 */
function debtorIssues(invoice: ExportCustomerPayment['invoice']): Issue[] {
  const repairable =
    invoice.invoice_number &&
    invoice.site_id &&
    invoice.legal_entity_id &&
    (invoice.status === InvoiceStatus.FINALIZED ||
      invoice.status === InvoiceStatus.ISSUED ||
      invoice.status === InvoiceStatus.PAID) &&
    isInvoiceSnapshotV2(invoice.snapshot);
  const missing = repairable
    ? findLinesWithoutAllocation(
        orderItemsBySnapshot(invoice).items,
        invoice.snapshot,
      )
    : [];
  const number = invoice.invoice_number ?? '';
  if (missing.length === 0) {
    return [
      {
        code: 'LEGACY_DOCUMENT_UNSUPPORTED',
        message: `Invoice ${number} has no customer account that can be added; book this payment by hand.`,
      },
    ];
  }
  return missing.map(({ item, lineNumber }) => ({
    code: 'ACCOUNTING_MAPPING_INCOMPLETE',
    message: `Invoice ${number} has no frozen debtor account.`,
    line: {
      itemId: item.id,
      lineNumber,
      description: item.description ?? '',
      invoiceId: invoice.id,
    },
  }));
}

function bookingAccounts(
  kind: CustomerPaymentKind,
  invoice: ExportCustomerPayment['invoice'],
  rules: AccountingExportAllocationRules,
  bookedOn: string | null,
): { debtor: string; contra: string; issues: Issue[] } {
  const debtor = debtorAccountOf(invoice);
  const contra = bookedOn ? { account: bookedOn } : contraAccount(kind, rules);
  const account = 'account' in contra ? contra.account : '';
  if (!debtor || !invoice.invoice_number) {
    const issues = debtorIssues(invoice);
    // Beyond repair: no other gap matters, the payment stays out of the file.
    const beyondRepair = issues[0].code === 'LEGACY_DOCUMENT_UNSUPPORTED';
    if (!beyondRepair && 'issue' in contra) issues.push(contra.issue);
    return { debtor, contra: account, issues };
  }
  return {
    debtor,
    contra: account,
    issues: 'issue' in contra ? [contra.issue] : [],
  };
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
  { entry, payment, day }: PaymentEvent,
  rules: AccountingExportAllocationRules,
): AccountingExportCandidate | null {
  const kind = KIND_BY_METHOD[entry.method]!;
  const reversal = entry.kind === 'REVERSAL';
  const alreadyExported = Boolean(
    reversal ? payment.export_reversed_at : payment.export_booked_at,
  );
  const counter = countersBooking(entry, payment);
  // One event, one way: the accounting program books the bank statement itself. What ACP booked, it also counters.
  const fromStatement =
    !counter &&
    kind !== 'CUSTOMER_OFFSET' &&
    rules.customerPaymentSource === 'BANK_STATEMENT';
  if (fromStatement && !alreadyExported) return null;

  const { invoice } = payment;
  const head = {
    id: reversal ? `${payment.id}${REVERSAL_SUFFIX}` : payment.id,
    kind,
    number: invoice.invoice_number,
    date: day,
  };
  const accounts = bookingAccounts(
    kind,
    invoice,
    rules,
    counter ? payment.export_booked_account : null,
  );
  // What an earlier run wrote is never written again, so later settings cannot block it.
  const issues = alreadyExported ? [] : accounts.issues;
  return {
    ...head,
    siteId: payment.site_id,
    invoiceId: invoice.id,
    snapshotHash: computeSnapshotHash({
      id: head.id,
      date: entry.valueDate,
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
  // Bookings are grouped by the account written, which a later counter entry uses again.
  const groups = new Map<string, { account: string | null; ids: string[] }>();
  for (const candidate of written) {
    const account = candidate.id.endsWith(REVERSAL_SUFFIX)
      ? null
      : candidate.rows[0].revenueAccount;
    const group = groups.get(account ?? '') ?? { account, ids: [] };
    group.ids.push(candidate.id.replace(REVERSAL_SUFFIX, ''));
    groups.set(account ?? '', group);
  }
  for (const { account, ids } of groups.values()) {
    const [field, data] = account
      ? ([
          'export_booked_at',
          { export_booked_at: exportedAt, export_booked_account: account },
        ] as const)
      : (['export_reversed_at', { export_reversed_at: exportedAt }] as const);
    const updated = await tx.payment.updateMany({
      where: { tenant_id: tenantId, id: { in: ids }, [field]: null },
      data,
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
