import { PaymentStatus, type Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { loadBankInvoices, type BankInvoice } from './bank-matching.query.js';

export function fingerprint(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const REVISION_V2 = 'v2:';

// Optimistic concurrency fingerprint. Finalized credit notes are deliberately not part of it (AUT-2659): they
// never touch the invoice row and the undo recomputes the balance with them anyway.
export function invoiceRevision(invoice: BankInvoice, excludePayment?: string) {
  return (
    REVISION_V2 +
    fingerprint({
      updatedAt: invoice.updatedAt,
      status: invoice.status,
      gross: invoice.total_gross,
      payments: invoice.payments.filter(({ id }) => id !== excludePayment),
    })
  );
}

// Rows stored before v2 hashed the credit notes finalized at that time; later credits must not invalidate them.
function legacyInvoiceRevision(
  invoice: BankInvoice,
  payment: { id: string; createdAt: Date },
) {
  return fingerprint({
    updatedAt: invoice.updatedAt,
    status: invoice.status,
    gross: invoice.total_gross,
    credits: invoice.credit_notes
      .filter(
        ({ finalized_at }) =>
          !finalized_at || finalized_at <= payment.createdAt,
      )
      .map(({ id, total_gross }) => ({ id, total_gross })),
    payments: invoice.payments.filter(({ id }) => id !== payment.id),
  });
}

export function matchesStoredRevision(
  invoice: BankInvoice,
  payment: {
    id: string;
    createdAt: Date;
    bank_invoice_revision: string | null;
  },
) {
  return payment.bank_invoice_revision?.startsWith(REVISION_V2)
    ? invoiceRevision(invoice, payment.id) === payment.bank_invoice_revision
    : legacyInvoiceRevision(invoice, payment) === payment.bank_invoice_revision;
}

type RevisionScope = {
  tenantId: string;
  siteId: string;
  legalEntityId: string;
  invoiceId: string;
};

async function loadRevisionView(
  tx: Prisma.TransactionClient,
  scope: RevisionScope,
): Promise<BankInvoice | undefined> {
  const [invoice] = await loadBankInvoices(
    tx,
    {
      access: { tenantId: scope.tenantId, siteIds: [scope.siteId] },
      transfer: { legal_entity_id: scope.legalEntityId },
    },
    { ids: [scope.invoiceId] },
  );
  return invoice;
}

/**
 * AUT-4237: runs a change of the invoice row that moves no money, so that the bank allocations which could be
 * undone before it still can. An allocation that was already blocked stays blocked.
 */
export async function keepBankUndoPossible(
  tx: Prisma.TransactionClient,
  scope: RevisionScope,
  change: () => Promise<void>,
): Promise<void> {
  const before = await loadRevisionView(tx, scope);
  const allocations = before
    ? await tx.payment.findMany({
        where: {
          tenant_id: scope.tenantId,
          invoice_id: scope.invoiceId,
          status: PaymentStatus.SETTLED,
          bank_invoice_revision: { not: null },
        },
        select: { id: true, createdAt: true, bank_invoice_revision: true },
      })
    : [];
  const undoable = allocations.filter((payment) =>
    matchesStoredRevision(before!, payment),
  );
  await change();
  if (!undoable.length) return;
  const after = (await loadRevisionView(tx, scope))!;
  for (const { id } of undoable) {
    await tx.payment.updateMany({
      where: { id, tenant_id: scope.tenantId },
      data: { bank_invoice_revision: invoiceRevision(after, id) },
    });
  }
}
