import {
  LegacyDocumentType,
  MigrationRunStatus,
  PaymentStatus,
  Prisma,
  type BankTransaction,
} from '@prisma/client';
import { openItemCustomerName } from '../legacy-document/legacy-open-item.view.js';
import type { BankExportLine } from './bank-export-csv.js';
import type { BankLegacyOpenItemDto } from './bank-matching.dto.js';
import { extractInvoiceNumbers } from './bank-referenced-invoices.js';

/** Stored as the ignore reason of a filed credit; the UI localizes it from `legacyDocNo` (AUT-2978). */
export const BANK_LEGACY_FILING_REASON = 'Altposten Vorsystem';

const MAX_HINTS = 5;

const CUSTOMER_SELECT = {
  select: { id: true, company_name: true, first_name: true, last_name: true },
} as const;

type FilingSource = Pick<
  BankTransaction,
  'tenant_id' | 'legal_entity_id' | 'reference_text'
>;

/** Open receivables of the current legacy snapshot whose document number stands in the reference (ADR-0031: read only). */
export async function loadLegacyOpenItemHints(
  db: Pick<Prisma.TransactionClient, 'legacyDocument'>,
  transfer: FilingSource,
): Promise<BankLegacyOpenItemDto[]> {
  const numbers = extractInvoiceNumbers(transfer.reference_text);
  if (!numbers.length) return [];
  const rows = await db.legacyDocument.findMany({
    where: {
      tenant_id: transfer.tenant_id,
      legal_entity_id: transfer.legal_entity_id,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      superseded_by_run_id: null,
      migration_run: { status: MigrationRunStatus.APPLIED },
      doc_no: { in: numbers, mode: 'insensitive' },
      currency: 'EUR',
      remaining_amount: { gt: new Prisma.Decimal(0) },
    },
    orderBy: [{ doc_no: 'asc' }, { id: 'asc' }],
    take: MAX_HINTS,
    select: {
      id: true,
      doc_no: true,
      remaining_amount: true,
      customer: CUSTOMER_SELECT,
    },
  });
  return rows.map((row) => ({
    id: row.id,
    docNo: row.doc_no,
    customerName: openItemCustomerName(row as never),
    remainingAmount: row.remaining_amount!.toFixed(2),
  }));
}

/** Restoring a filed credit keeps the record: an exported filing still needs its reversal line. */
export function reverseLegacyFiling(
  db: Pick<Prisma.TransactionClient, 'bankLegacyFiling'>,
  tenantId: string,
  transactionId: string,
) {
  return db.bankLegacyFiling.updateMany({
    where: {
      tenant_id: tenantId,
      bank_transaction_id: transactionId,
      reversed_at: null,
    },
    data: { reversed_at: new Date() },
  });
}

const FILING_SELECT = {
  id: true,
  legacy_document_id: true,
  doc_no: true,
  createdAt: true,
  reversed_at: true,
  export_batch_id: true,
  bank_transaction_id: true,
  bank_transaction: {
    select: {
      bank_ref: true,
      amount: true,
      currency: true,
      reference_text: true,
      booking_date: true,
    },
  },
} satisfies Prisma.BankLegacyFilingSelect;

type PendingFiling = Prisma.BankLegacyFilingGetPayload<{
  select: typeof FILING_SELECT;
}>;

function toLine(
  filing: PendingFiling,
  customerName: string,
  transferRemainder: string,
): BankExportLine {
  const reversal = Boolean(filing.export_batch_id);
  const transfer = filing.bank_transaction;
  return {
    entryType: reversal ? 'REVERSAL' : 'LEGACY',
    allocationId: reversal ? `${filing.id}:R` : filing.id,
    reversesAllocationId: reversal ? filing.id : null,
    reversesBatchId: filing.export_batch_id,
    bankReference: transfer.bank_ref,
    invoiceNumber: filing.doc_no,
    customerName,
    referenceText: transfer.reference_text ?? '',
    // Like every Storno line (AUT-2930), so that the column Betrag adds up.
    amount: (reversal ? transfer.amount.negated() : transfer.amount).toFixed(2),
    currency: transfer.currency,
    transferRemainder,
    entryAt: reversal ? filing.reversed_at! : filing.createdAt,
    bookingDate: transfer.booking_date.toISOString().slice(0, 10),
  };
}

/** The customer of each filed open item, by item id. */
export async function loadFilingCustomerNames(
  db: Pick<Prisma.TransactionClient, 'legacyDocument'>,
  tenantId: string,
  documentIds: string[],
) {
  const documents = await db.legacyDocument.findMany({
    where: { tenant_id: tenantId, id: { in: documentIds } },
    select: { id: true, customer: CUSTOMER_SELECT },
  });
  return new Map(
    documents.map((row) => [row.id, openItemCustomerName(row as never)]),
  );
}

/** Never exported filings, and reversals of exported ones. */
export async function loadPendingLegacyFilings(
  db: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
) {
  const pending = await db.bankLegacyFiling.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      OR: [
        { export_batch_id: null, reversed_at: null },
        {
          export_batch_id: { not: null },
          reversed_at: { not: null },
          reversal_batch_id: null,
        },
      ],
    },
    select: FILING_SELECT,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const names = pending.length
    ? await loadFilingCustomerNames(
        db,
        tenantId,
        pending.map((filing) => filing.legacy_document_id),
      )
    : new Map<string, string>();
  const filings = pending.filter((filing) => !filing.export_batch_id);
  const reversals = pending.filter((filing) => filing.export_batch_id);
  return { filings, reversals, names };
}

export function legacyExportLines(
  pending: Awaited<ReturnType<typeof loadPendingLegacyFilings>>,
  remainderOf: (transactionId: string) => string,
): BankExportLine[] {
  return [...pending.filings, ...pending.reversals].map((filing) =>
    toLine(
      filing,
      pending.names.get(filing.legacy_document_id) ?? '',
      remainderOf(filing.bank_transaction_id),
    ),
  );
}

export async function markLegacyFilingsExported(
  db: Prisma.TransactionClient,
  tenantId: string,
  batchId: string,
  pending: { filings: { id: string }[]; reversals: { id: string }[] },
) {
  const [exported, reversed] = await Promise.all([
    db.bankLegacyFiling.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: pending.filings.map((filing) => filing.id) },
        export_batch_id: null,
      },
      data: { export_batch_id: batchId },
    }),
    db.bankLegacyFiling.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: pending.reversals.map((filing) => filing.id) },
        reversal_batch_id: null,
      },
      data: { reversal_batch_id: batchId },
    }),
  ]);
  return (
    exported.count === pending.filings.length &&
    reversed.count === pending.reversals.length
  );
}

/** Only a whole, open EUR credit can be filed: nothing of it may already be booked. */
export function canFileAsLegacy(
  transfer: Pick<BankTransaction, 'status' | 'currency'>,
  payments: readonly { status: PaymentStatus }[],
) {
  return (
    transfer.status === 'UNMATCHED' &&
    transfer.currency === 'EUR' &&
    payments.length === 0
  );
}
