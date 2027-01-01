import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  buildBookingText,
  isCreditNoteSnapshotV2,
} from './accounting-export-booking-rows.js';
import {
  isCreditedDownPaymentLine,
  type CreditedInvoice,
} from './accounting-export-margin.js';
import { manifestKey, readManifest } from './accounting-export-manifest.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type {
  AccountingExportBookingRow,
  AccountingExportCandidate,
} from './accounting-export.types.js';
import { toDatevBelegfeld1 } from './datev-belegfeld.js';
import { decodeDatevCsv } from './datev-csv.util.js';
import { DATEV_DATA_COLUMN_INDEX as COLUMN } from './datev-format.constants.js';

type CreditNote = CreditedInvoice & {
  id: string;
  credit_number: string | null;
  snapshot: unknown;
};

type Reversal = {
  candidate: AccountingExportCandidate;
  creditNote: CreditNote;
  lineIds: ReadonlySet<string>;
};

const logger = new Logger('AccountingExportDeliveredCredits');

const unquote = (field: string | undefined) => field?.replace(/^"|"$/g, '');

function downPaymentLineIdsOf(creditNote: CreditNote): Set<string> {
  const { snapshot } = creditNote;
  return new Set(
    isCreditNoteSnapshotV2(snapshot) && snapshot.tax_mode === 'MARGIN_SCHEME'
      ? snapshot.items
          .filter((line) => isCreditedDownPaymentLine(creditNote, line))
          .map((line) => line.id)
      : [],
  );
}

export type DatevFileRecord = (string | undefined)[];

export const readDatevRecords = (fileBytes: Uint8Array): DatevFileRecord[] =>
  decodeDatevCsv(Buffer.from(fileBytes))
    .split('\r\n')
    .map((record) => record.split(';').map(unquote));

/** The contra accounts of the rows a DATEV file holds for the lines a credit note took back on the debit side. */
function writtenAccounts(
  records: DatevFileRecord[],
  creditNumber: string,
  row: AccountingExportBookingRow,
): string[] {
  const text = buildBookingText({
    documentKind: 'CREDIT_NOTE',
    documentNumber: creditNumber,
    originalInvoiceNumber: row.originalInvoiceNumber,
  });
  return records
    .filter(
      (fields) =>
        fields[COLUMN.BELEGFELD_1] === toDatevBelegfeld1(creditNumber) &&
        fields[COLUMN.BUCHUNGSTEXT] === text &&
        fields[COLUMN.KONTO] === row.debtorAccount &&
        fields[COLUMN.SOLL_HABEN] === 'S',
    )
    .map((fields) => fields[COLUMN.GEGENKONTO] ?? '');
}

/**
 * Before AUT-4882 a margin credit note wrote its down payment line on the trade-in account, and only a credit note
 * with one negative line could be exported. So a file without a row on the line's own account was written by that
 * rule, and its first debit row names the account to take back. A rounding row can only follow it: rounding is
 * appended last and grouping keeps the order.
 */
function asWritten(
  { candidate, creditNote, lineIds }: Reversal,
  records: DatevFileRecord[],
): AccountingExportCandidate {
  return {
    ...candidate,
    rows: candidate.rows.map((row) => {
      if (!lineIds.has(row.lineId)) return row;
      const written = writtenAccounts(
        records,
        creditNote.credit_number ?? '',
        row,
      );
      if (written.length === 0) {
        logger.warn(
          `Credit note ${creditNote.id} is delivered, but its down payment row was not found in the file.`,
        );
      }
      return written.length === 0 || written.includes(row.revenueAccount)
        ? row
        : { ...row, revenueAccount: written[0] };
    }),
  };
}

/**
 * AUT-4882: the reversal of a credit note that is already in a file takes a down payment line back from the account
 * that file names. The file is read only for a margin credit note with such a line.
 */
export async function reverseDownPaymentsAsDelivered(
  client: Pick<Prisma.TransactionClient, 'accountingExport'>,
  scope: { tenantId: string; legalEntityId: string },
  candidates: AccountingExportCandidate[],
  creditNotes: readonly CreditNote[],
  delivered: ReadonlySet<string>,
): Promise<AccountingExportCandidate[]> {
  const notes = new Map(creditNotes.map((note) => [note.id, note]));
  const reversals = candidates.flatMap((candidate): Reversal[] => {
    const creditNote = notes.get(candidate.id.replace(REVERSAL_SUFFIX, ''));
    if (
      candidate.kind !== 'CREDIT_NOTE_REVERSAL' ||
      !creditNote ||
      delivered.has(manifestKey(candidate)) ||
      !delivered.has(manifestKey({ kind: 'CREDIT_NOTE', id: creditNote.id }))
    ) {
      return [];
    }
    const lineIds = downPaymentLineIdsOf(creditNote);
    return lineIds.size > 0 ? [{ candidate, creditNote, lineIds }] : [];
  });
  if (reversals.length === 0) return candidates;

  const runs = await client.accountingExport.findMany({
    where: {
      tenant_id: scope.tenantId,
      legal_entity_id: scope.legalEntityId,
      withdrawn_at: null,
      OR: reversals.map(({ creditNote }) => ({
        document_manifest: {
          array_contains: [{ id: creditNote.id, kind: 'CREDIT_NOTE' }],
        },
      })),
    },
    select: { document_manifest: true, file_bytes: true },
  });
  const runOf = new Map(
    runs.flatMap((run) =>
      readManifest(run.document_manifest).map(
        (entry) => [manifestKey(entry), run] as const,
      ),
    ),
  );
  const recordsOf = new Map(
    runs.map((run) => [run, readDatevRecords(run.file_bytes)] as const),
  );
  const corrected = new Map(
    reversals.flatMap((reversal) => {
      const run = runOf.get(
        manifestKey({ kind: 'CREDIT_NOTE', id: reversal.creditNote.id }),
      );
      const records = run && recordsOf.get(run);
      return records
        ? [[reversal.candidate.id, asWritten(reversal, records)] as const]
        : [];
    }),
  );
  return candidates.map(
    (candidate) => corrected.get(candidate.id) ?? candidate,
  );
}
