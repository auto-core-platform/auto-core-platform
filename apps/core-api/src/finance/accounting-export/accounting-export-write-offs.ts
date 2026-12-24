import { InvoiceTaxMode, InvoiceWriteOffReason } from '@prisma/client';
import type { CreditNoteSnapshotV2 } from '../../credit-notes/credit-note-snapshot.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  fillMissingAllocations,
  type WriteOffTaxLine,
} from '../write-off/write-off-tax.js';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import { buildCreditRows } from './accounting-export-booking-rows.js';
import { buildExportDocumentDateFilter } from './accounting-export-period.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type { AccountingExportBookingRow } from './accounting-export.types.js';

const REASON_LABEL: Record<InvoiceWriteOffReason, string> = {
  SKONTO: 'Skonto',
  SMALL_AMOUNT: 'Kleinbetrag',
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
      OR: [
        // Undone before any export: nothing to book and nothing to take back.
        {
          booked_on: range,
          OR: [{ reversed_on: null }, { exported_at: { not: null } }],
        },
        { reversed_on: range, exported_at: { not: null } },
      ],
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

function creditShapedSnapshot(
  writeOff: LoadedWriteOff,
  date: string,
): CreditNoteSnapshotV2 {
  const lines = fillMissingAllocations(
    writeOff.tax_lines as unknown as WriteOffTaxLine[],
    writeOff.invoice,
  );
  const margin = lines.find((line) => line.margin);
  return {
    schema_version: 2,
    document_kind: 'CREDIT_NOTE',
    date,
    tax_mode: margin ? InvoiceTaxMode.MARGIN_SCHEME : InvoiceTaxMode.STANDARD,
    ...(margin ? { margin: { margin_tax: margin.tax } } : {}),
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
  return {
    id: isReversal ? `${writeOff.id}${REVERSAL_SUFFIX}` : writeOff.id,
    invoiceId: writeOff.invoice_id,
    invoiceNumber: writeOff.invoice.invoice_number ?? '',
    siteId: writeOff.site_id,
    date,
    isReversal,
    reason: writeOff.reason,
    amount: writeOff.amount.toFixed(2),
    invoiceSnapshot: writeOff.invoice.snapshot,
    snapshot: creditShapedSnapshot(writeOff, date),
  };
}

/**
 * AUT-2915: write-offs of a period. An exported write-off that was undone later gets a counter booking on the
 * day of the undo; the original entry stays part of its own period.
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
    const entries: WriteOffExportEntry[] = [];
    if (
      inRange(writeOff.booked_on) &&
      (!writeOff.reversed_on || writeOff.exported_at)
    ) {
      entries.push(toEntry(writeOff, writeOff.booked_on, false));
    }
    if (inRange(writeOff.reversed_on) && writeOff.exported_at) {
      entries.push(toEntry(writeOff, writeOff.reversed_on, true));
    }
    return entries;
  });
}

/** Booked like a credit against the invoice; the counter booking mirrors it on the debit side. */
export function buildWriteOffRows(
  entry: WriteOffExportEntry,
  rules: AccountingExportAllocationRules,
): AccountingExportBookingRow[] {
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
