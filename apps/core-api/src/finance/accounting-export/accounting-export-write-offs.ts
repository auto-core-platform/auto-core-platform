import { InvoiceTaxMode, InvoiceWriteOffReason, Prisma } from '@prisma/client';
import type { CreditNoteSnapshotV2 } from '../../credit-notes/credit-note-snapshot.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  fillMissingAllocations,
  type WriteOffTaxLine,
} from '../write-off/write-off-tax.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import {
  buildBadDebtRows,
  isBadDebtReason,
} from './accounting-export-bad-debt.js';
import { buildCreditRows } from './accounting-export-booking-rows.js';
import { buildExportDocumentDateFilter } from './accounting-export-period.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

const REASON_LABEL: Record<InvoiceWriteOffReason, string> = {
  SKONTO: 'Skonto',
  SMALL_AMOUNT: 'Kleinbetrag',
  INSOLVENCY: 'Forderungsverlust',
  SETTLEMENT_OR_JUDGEMENT: 'Forderungsverlust',
  OWN_WAIVER: 'Forderungsverlust',
  RECOVERY: 'Zahlungseingang ausgebucht',
};

type LoadedWriteOff = Awaited<ReturnType<typeof findWriteOffs>>[number];

export type WriteOffExportEntry = {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  siteId: string;
  date: string;
  isReversal: boolean;
  reason: InvoiceWriteOffReason;
  amount: string;
  /** VAT split of the entry with positive amounts. */
  lines: WriteOffTaxLine[];
  /** AUT-4237: posting day of the entry itself; differs from `date` for a counter booking. */
  bookedOn: string;
  /** AUT-4237: day the receivable became uncollectable; it decides the VAT month. */
  uncollectibleOn: string | null;
  invoiceSnapshot: unknown;
  /** The frozen VAT split in credit-note shape, so the credit rules and rows apply unchanged. */
  snapshot: CreditNoteSnapshotV2;
};

function findWriteOffs(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  range: { gte: Date; lt: Date },
) {
  return prisma.invoiceWriteOff.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      // AUT-3338: a down payment books the money received only, so its unpaid rest has nothing to take back.
      invoice: { down_payment: { is: null } },
      OR: [{ booked_on: range }, { reversed_on: range }],
    },
    include: {
      invoice: {
        select: {
          invoice_number: true,
          snapshot: true,
          items: { select: { id: true, accounting_snapshot: true } },
        },
      },
    },
    orderBy: [{ booked_on: 'asc' }, { id: 'asc' }],
  });
}

const absolute = (value: string) => new Prisma.Decimal(value).abs().toFixed(2);

/** Money received on a written-off receivable is stored negative; the booking side carries that. */
function entryLines(writeOff: LoadedWriteOff): WriteOffTaxLine[] {
  return fillMissingAllocations(
    writeOff.tax_lines as unknown as WriteOffTaxLine[],
    writeOff.invoice,
  ).map((line) => ({
    ...line,
    net: absolute(line.net),
    tax: absolute(line.tax),
    gross: absolute(line.gross),
  }));
}

function creditShapedSnapshot(
  writeOff: LoadedWriteOff,
  lines: WriteOffTaxLine[],
  date: string,
): CreditNoteSnapshotV2 {
  const margin = lines.find((line) => line.margin);
  // The buyer's VAT ID of an IG or reverse-charge invoice, as a credit note keeps it.
  const { tax_case } = (writeOff.invoice.snapshot ?? {}) as Pick<
    CreditNoteSnapshotV2,
    'tax_case'
  >;
  return {
    schema_version: 2,
    document_kind: 'CREDIT_NOTE',
    date,
    tax_mode: margin ? InvoiceTaxMode.MARGIN_SCHEME : InvoiceTaxMode.STANDARD,
    ...(margin ? { margin: { margin_tax: margin.tax } } : {}),
    ...(tax_case ? { tax_case } : {}),
    original_document: { number: writeOff.invoice.invoice_number ?? '' },
    items: lines.map((line, index) => ({
      id: `${writeOff.id}:${index}`,
      net: line.net,
      tax: line.tax,
      gross: line.gross,
      accounting_allocation: line.allocation,
    })),
  } as unknown as CreditNoteSnapshotV2;
}

function toEntry(
  writeOff: LoadedWriteOff,
  day: Date,
  isReversal: boolean,
): WriteOffExportEntry {
  const date = day.toISOString().slice(0, 10);
  const lines = entryLines(writeOff);
  return {
    id: isReversal ? `${writeOff.id}${REVERSAL_SUFFIX}` : writeOff.id,
    invoiceId: writeOff.invoice_id,
    invoiceNumber: writeOff.invoice.invoice_number ?? '',
    siteId: writeOff.site_id,
    date,
    isReversal,
    reason: writeOff.reason,
    amount: writeOff.amount.toFixed(2),
    lines,
    bookedOn: writeOff.booked_on.toISOString().slice(0, 10),
    uncollectibleOn:
      writeOff.uncollectible_on?.toISOString().slice(0, 10) ?? null,
    invoiceSnapshot: writeOff.invoice.snapshot,
    snapshot: creditShapedSnapshot(writeOff, lines, date),
  };
}

/** Booked and undone on the same day and never written: both entries would only cancel each other. */
function cancelsItself({
  booked_on,
  reversed_on,
  exported_at,
}: LoadedWriteOff): boolean {
  return !exported_at && reversed_on?.getTime() === booked_on.getTime();
}

/**
 * AUT-2915: write-offs of a period. As for payments, an undone write-off keeps its entry on its own day and gets a
 * counter booking on the day of the undo, whether or not its period was exported before the undo (AUT-4612).
 */
export async function loadWriteOffExportEntries(
  prisma: PrismaService,
  tenantId: string,
  legalEntityId: string,
  dateFrom: Date,
  dateTo: Date,
): Promise<WriteOffExportEntry[]> {
  const range = buildExportDocumentDateFilter(dateFrom, dateTo);
  const inRange = (day: Date | null): day is Date =>
    !!day && day >= range.gte && day < range.lt;
  const writeOffs = await findWriteOffs(prisma, tenantId, legalEntityId, range);

  return writeOffs.flatMap((writeOff) => {
    if (cancelsItself(writeOff)) return [];
    const entries: WriteOffExportEntry[] = [];
    if (inRange(writeOff.booked_on)) {
      entries.push(toEntry(writeOff, writeOff.booked_on, false));
    }
    if (inRange(writeOff.reversed_on)) {
      entries.push(toEntry(writeOff, writeOff.reversed_on, true));
    }
    return entries;
  });
}

/**
 * Skonto and small amounts are booked like a credit against the invoice; the counter booking mirrors it on the debit
 * side. Bad debts have rows of their own (AUT-4237).
 */
export function buildWriteOffRows(
  entry: WriteOffExportEntry,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
  if (isBadDebtReason(entry.reason)) {
    return buildBadDebtRows(entry, REASON_LABEL[entry.reason], rules);
  }
  const label = `${entry.isReversal ? 'Storno ' : ''}${REASON_LABEL[entry.reason]}`;
  const rows = buildCreditRows(
    {
      id: entry.id,
      credit_number: entry.invoiceNumber,
      snapshot: entry.snapshot,
    },
    rules,
  );
  return rows.map((row) => ({
    ...row,
    bookingText: `${label} ${entry.invoiceNumber}`.slice(0, 60),
    ...(entry.isReversal
      ? { documentKind: 'INVOICE' as const, polarity: 'S' as const }
      : {}),
  }));
}
