import {
  actorLabel,
  resolveAuditActors,
} from '../../audit/audit-actor.resolver.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { readSnapshotDocumentFacts } from './accounting-export-document-facts.js';
import {
  REVERSAL_SUFFIX,
  signedWriteOffAmount,
} from './accounting-export-write-off-ids.js';
import { loadCustomerPaymentAmounts } from './accounting-export-customer-payments.js';
import {
  isCustomerMoneyKind,
  type AccountingExportManifestDocument,
} from './accounting-export.types.js';

/**
 * Display name of each run's creator as history views show it (AUT-2558):
 * members of this tenant only, never the e-mail address (AUT-2893).
 */
export async function loadCreatorNames(
  prisma: PrismaService,
  tenantId: string,
  runs: readonly {
    created_by_user_id: string | null;
    withdrawn_by_user_id?: string | null;
  }[],
): Promise<Map<string, string>> {
  const userIds = runs.flatMap((run) => [
    run.created_by_user_id,
    run.withdrawn_by_user_id ?? null,
  ]);
  const actors = await resolveAuditActors(prisma, tenantId, userIds);
  const names = new Map<string, string>();
  for (const [userId, actor] of actors) {
    const name = actorLabel(actor);
    if (name) names.set(userId, name);
  }
  return names;
}

type Amounts = Map<string, string | null>;

/** Keyed by manifest id: a write-off and its counter booking are two entries of one record. */
async function loadWriteOffAmounts(
  prisma: PrismaService,
  tenantId: string,
  manifestIds: readonly string[],
): Promise<[string, string][]> {
  const entries = manifestIds.map((manifestId) => ({
    manifestId,
    isReversal: manifestId.endsWith(REVERSAL_SUFFIX),
    id: manifestId.replace(REVERSAL_SUFFIX, ''),
  }));
  const rows = await prisma.invoiceWriteOff.findMany({
    where: { tenant_id: tenantId, id: { in: entries.map(({ id }) => id) } },
    select: { id: true, amount: true },
  });
  const amounts = new Map(rows.map((row) => [row.id, row.amount.toFixed(2)]));
  return entries.flatMap(({ manifestId, isReversal, id }) => {
    const amount = amounts.get(id);
    return amount
      ? [[manifestId, signedWriteOffAmount(amount, isReversal)]]
      : [];
  });
}

async function loadGrossByDocumentId(
  prisma: PrismaService,
  tenantId: string,
  documents: readonly AccountingExportManifestDocument[],
): Promise<Amounts> {
  const idsOf = (kind: AccountingExportManifestDocument['kind']) =>
    documents.flatMap((document) =>
      document.kind === kind ? document.id : [],
    );
  const where = (ids: string[]) => ({ tenant_id: tenantId, id: { in: ids } });
  // AUT-2954: a reversal is listed as `<creditNoteId>:reversal`.
  const reversedIds = idsOf('CREDIT_NOTE_REVERSAL').map((id) =>
    id.replace(REVERSAL_SUFFIX, ''),
  );
  const paymentIds = documents.flatMap((document) =>
    isCustomerMoneyKind(document.kind) ? document.id : [],
  );
  const [
    invoices,
    creditNotes,
    reversed,
    bills,
    vendorCredits,
    writeOffs,
    payments,
  ] = await Promise.all([
    prisma.invoice.findMany({
      where: where(idsOf('INVOICE')),
      select: { id: true, snapshot: true },
    }),
    prisma.creditNote.findMany({
      where: where(idsOf('CREDIT_NOTE')),
      select: { id: true, snapshot: true },
    }),
    prisma.creditNote.findMany({
      where: where(reversedIds),
      select: { id: true, snapshot: true },
    }),
    prisma.purchaseInvoice.findMany({
      where: where(idsOf('PURCHASE_INVOICE')),
      select: { id: true, total_amount: true },
    }),
    prisma.vendorCreditNote.findMany({
      where: where(idsOf('VENDOR_CREDIT_NOTE')),
      select: { id: true, total_amount: true },
    }),
    loadWriteOffAmounts(prisma, tenantId, idsOf('WRITE_OFF')),
    loadCustomerPaymentAmounts(prisma, tenantId, paymentIds),
  ]);
  return new Map([
    ...writeOffs,
    ...payments,
    ...invoices.map(
      (row) =>
        [
          row.id,
          readSnapshotDocumentFacts(row.snapshot, 1).grossTotal,
        ] as const,
    ),
    ...creditNotes.map(
      (row) =>
        [
          row.id,
          readSnapshotDocumentFacts(row.snapshot, -1).grossTotal,
        ] as const,
    ),
    // The counter document takes the credit note back, so it counts positive.
    ...reversed.map(
      (row) =>
        [
          `${row.id}${REVERSAL_SUFFIX}`,
          readSnapshotDocumentFacts(row.snapshot, 1).grossTotal,
        ] as const,
    ),
    // Incoming bills count negative, as in the readiness list.
    ...bills.map((row) => [row.id, row.total_amount.neg().toFixed(2)] as const),
    // Money back from the supplier: the opposite sign of a bill.
    ...vendorCredits.map(
      (row) => [row.id, row.total_amount.toFixed(2)] as const,
    ),
  ]);
}

/** Signed gross sum in cents; null when a document that has an amount cannot be read. */
function sumGross(
  documents: readonly {
    kind: AccountingExportManifestDocument['kind'];
    grossTotal: string | null;
  }[],
): string | null {
  // Stock adjustments are value postings without a gross amount; payments move money, they are no turnover.
  const billable = documents.filter(
    (document) =>
      document.kind !== 'STOCK_ADJUSTMENT' &&
      !isCustomerMoneyKind(document.kind),
  );
  if (billable.length === 0) return null;
  let cents = 0;
  for (const { grossTotal } of billable) {
    if (grossTotal === null) return null;
    cents += Math.round(Number(grossTotal) * 100);
  }
  return (cents / 100).toFixed(2);
}

/** The documents in the file of one run with their gross amounts and the sum. */
export async function loadRunDocuments(
  prisma: PrismaService,
  tenantId: string,
  manifest: unknown,
) {
  const entries = Array.isArray(manifest)
    ? (manifest as AccountingExportManifestDocument[])
    : [];
  const amounts = await loadGrossByDocumentId(prisma, tenantId, entries);
  const documents = entries.map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    number: entry.number,
    date: entry.date,
    grossTotal: entry.bookedGross ?? amounts.get(entry.id) ?? null,
  }));
  return { documents, grossTotal: sumGross(documents) };
}
