import type { Prisma } from '@prisma/client';
import { manifestKey, readManifest } from './accounting-export-manifest.js';
import { computeSnapshotHash } from './accounting-export-hash.js';
import { REVERSAL_SUFFIX } from './accounting-export-write-off-ids.js';
import type { AccountingExportCandidate } from './accounting-export.types.js';

/**
 * AUT-4672 (ADR-0058 "Everything is delivered once"): what a run that was not taken back wrote into its file is never
 * written again. The run's manifest is the record, so runs made before this rule count as delivered too.
 */
export async function loadDeliveredKeys(
  client: Pick<Prisma.TransactionClient, 'accountingExport'>,
  tenantId: string,
  legalEntityId: string,
): Promise<Set<string>> {
  const runs = await client.accountingExport.findMany({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      withdrawn_at: null,
    },
    select: { document_manifest: true },
  });
  return new Set(
    runs.flatMap((run) =>
      readManifest(run.document_manifest).map((entry) => manifestKey(entry)),
    ),
  );
}

export function markDelivered(
  candidates: AccountingExportCandidate[],
  delivered: ReadonlySet<string>,
): AccountingExportCandidate[] {
  return candidates.map((candidate) =>
    delivered.has(manifestKey(candidate))
      ? { ...candidate, alreadyExported: true }
      : candidate,
  );
}

/** Ids of the delivered, not yet countered documents of one kind. */
export function deliveredIds(
  delivered: ReadonlySet<string>,
  kind: 'INVOICE' | 'PURCHASE_INVOICE',
): string[] {
  const prefix = `${kind}:`;
  return [...delivered]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .filter((id) => !id.includes(':'));
}

const OPPOSITE_SIDE = { S: 'H', H: 'S' } as const;

/**
 * The counter booking of a delivered document that was cancelled afterwards: the same amounts on the opposite side.
 * A sales invoice is countered the way a credit note books, which every file format accepts.
 */
export function toCounterBooking(
  candidate: AccountingExportCandidate,
): AccountingExportCandidate {
  const id = `${candidate.id}${REVERSAL_SUFFIX}`;
  const negated = candidate.grossTotal?.startsWith('-')
    ? candidate.grossTotal.slice(1)
    : candidate.grossTotal && `-${candidate.grossTotal}`;
  return {
    ...candidate,
    id,
    snapshotHash: computeSnapshotHash({ reversal: candidate.snapshotHash }),
    grossTotal: negated,
    ...(negated ? { bookedGross: negated } : {}),
    rows: candidate.rows.map((row) => ({
      ...row,
      documentId: id,
      ...(row.documentKind === 'INVOICE'
        ? {
            documentKind: 'CREDIT_NOTE' as const,
            originalInvoiceNumber: row.documentNumber,
          }
        : {}),
      polarity: OPPOSITE_SIDE[row.polarity],
      bookingText: `Storno ${row.bookingText}`.slice(0, 60),
    })),
    blockers: candidate.blockers.map((blocker) => ({
      ...blocker,
      documentId: id,
    })),
  };
}
