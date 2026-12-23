import { userDisplayName } from '../../bank-reconciliation/bank-user-display-name.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { readSnapshotDocumentFacts } from './accounting-export-document-facts.js';
import type { AccountingExportManifestDocument } from './accounting-export.types.js';

/**
 * Name (else e-mail) of each run's creator, looked up through this tenant's
 * memberships only, so roles without the member list still see a person (AUT-2893).
 */
export async function loadCreatorNames(
  prisma: PrismaService,
  tenantId: string,
  runs: readonly { created_by_user_id: string | null }[],
): Promise<Map<string, string>> {
  const userIds = [
    ...new Set(runs.flatMap((run) => run.created_by_user_id ?? [])),
  ];
  if (userIds.length === 0) return new Map();
  const members = await prisma.tenantMember.findMany({
    where: { tenant_id: tenantId, user_id: { in: userIds } },
    select: {
      user_id: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  });
  return new Map(
    members.map((member) => [member.user_id, userDisplayName(member.user)!]),
  );
}

type Amounts = Map<string, string | null>;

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
  const [invoices, creditNotes, bills] = await Promise.all([
    prisma.invoice.findMany({
      where: where(idsOf('INVOICE')),
      select: { id: true, snapshot: true },
    }),
    prisma.creditNote.findMany({
      where: where(idsOf('CREDIT_NOTE')),
      select: { id: true, snapshot: true },
    }),
    prisma.purchaseInvoice.findMany({
      where: where(idsOf('PURCHASE_INVOICE')),
      select: { id: true, total_amount: true },
    }),
  ]);
  return new Map([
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
    // Incoming bills count negative, as in the readiness list.
    ...bills.map((row) => [row.id, row.total_amount.neg().toFixed(2)] as const),
  ]);
}

/** Signed gross sum in cents; null when a document that has an amount cannot be read. */
function sumGross(
  documents: readonly { kind: string; grossTotal: string | null }[],
): string | null {
  // Stock adjustments are value postings without a gross amount.
  const billable = documents.filter(
    (document) => document.kind !== 'STOCK_ADJUSTMENT',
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
    grossTotal: amounts.get(entry.id) ?? null,
  }));
  return { documents, grossTotal: sumGross(documents) };
}
