import { PaymentStatus, Prisma } from '@prisma/client';

type Transfer = { id: string; amount: Prisma.Decimal };

/**
 * "Rest der Überweisung" per bank transaction at the time the batch is created, the same for every line of that
 * transfer: the amount minus its settled payments, or nothing while a legacy filing holds it (AUT-2978).
 */
export async function loadTransferRemainders(
  db: Pick<Prisma.TransactionClient, 'payment' | 'bankLegacyFiling'>,
  tenantId: string,
  transfers: readonly Transfer[],
): Promise<(transactionId: string) => string> {
  const amounts = new Map(transfers.map(({ id, amount }) => [id, amount]));
  const ofTransfers = {
    tenant_id: tenantId,
    bank_transaction_id: { in: [...amounts.keys()] },
  };
  const [settled, filed] = await Promise.all([
    db.payment.findMany({
      where: { ...ofTransfers, status: PaymentStatus.SETTLED },
      select: { bank_transaction_id: true, amount: true },
    }),
    db.bankLegacyFiling.findMany({
      where: { ...ofTransfers, reversed_at: null },
      select: { bank_transaction_id: true },
    }),
  ]);
  for (const { bank_transaction_id: id, amount } of settled) {
    amounts.set(id!, amounts.get(id!)!.minus(amount));
  }
  for (const { bank_transaction_id: id } of filed) {
    amounts.set(id, new Prisma.Decimal(0));
  }
  return (transactionId) => amounts.get(transactionId)!.toFixed(2);
}
