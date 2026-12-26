import { Prisma, VehicleLedgerEntryType } from '@prisma/client';
import type { VehicleLedgerService } from '../vehicle-ledger.service.js';

/**
 * AUT-4605: a sale with a supplier bill entered afterwards is taken back. Its result correction is
 * reversed, and the returned gross difference belongs to the cost of the car again.
 */
export async function reverseSoldBillDifference(
  tx: Prisma.TransactionClient,
  ledger: Pick<VehicleLedgerService, 'append'>,
  input: {
    tenantId: string;
    sale: { id: string; vehicle_id: string };
    takenBackAt: Date;
  },
): Promise<Prisma.Decimal> {
  const { tenantId, sale, takenBackAt } = input;
  const bills = await tx.vehiclePurchaseBill.findMany({
    where: { tenant_id: tenantId, vehicle_sale_id: sale.id },
    select: { difference: true },
  });
  if (bills.length === 0) return new Prisma.Decimal(0);
  const rows = await tx.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_sale_id: sale.id,
      entry_type: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
      reversal_of_id: null,
    },
    select: { id: true, amount: true },
  });
  for (const row of rows) {
    await ledger.append(
      {
        vehicleId: sale.vehicle_id,
        entryType: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
        amount: row.amount.negated(),
        vehicleSaleId: sale.id,
        reversalOfId: row.id,
        postingDate: takenBackAt,
        notes: 'Reversed by full credit note (AUT-4605)',
      },
      tx,
    );
  }
  return bills.reduce(
    (sum, bill) => sum.add(bill.difference),
    new Prisma.Decimal(0),
  );
}
