import { Prisma } from '@prisma/client';
import { needsAmlConfirmation, sumOf } from '../payment/payment-allocation.js';
import { BOOKED_STATES } from './cash-balance.js';

/**
 * Money laundering threshold for old-system invoices: the cash of one receipt, or of one old
 * invoice added over all its payments.
 */
export async function oldDocumentsNeedAml(
  db: Prisma.TransactionClient,
  tenantId: string,
  documents: { number: string; amount: Prisma.Decimal }[],
): Promise<boolean> {
  const earlier = new Map<string, Prisma.Decimal>();
  for (const { number } of documents) {
    const rows = await db.cashMovementLine.findMany({
      where: {
        tenant_id: tenantId,
        old_document_number: { equals: number, mode: 'insensitive' },
        accounting_credit_note_number: null,
        movement: {
          signing_state: { in: BOOKED_STATES },
          tenders: { some: { kind: 'CASH' } },
        },
      },
      select: { amount: true },
    });
    earlier.set(number, sumOf(rows.map((row) => row.amount)));
  }
  const parts = documents.map(({ number, amount }) => ({
    invoiceId: number,
    kind: 'CASH' as const,
    amount,
  }));
  return needsAmlConfirmation(parts, earlier);
}
