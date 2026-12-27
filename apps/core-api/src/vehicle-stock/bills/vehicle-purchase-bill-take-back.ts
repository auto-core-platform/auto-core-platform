import { Prisma, VehicleLedgerEntryType } from '@prisma/client';
import type { VehicleLedgerService } from '../vehicle-ledger.service.js';

/**
 * AUT-4605, AUT-3589: a sale with a supplier bill or a late cost entered afterwards is taken back. Its
 * result corrections are reversed, and the returned difference belongs to the cost of the car again.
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
  const rows = await tx.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_sale_id: sale.id,
      entry_type: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
      reversal_of_id: null,
    },
    select: { id: true, amount: true, cost_category: true },
  });
  for (const row of rows) {
    await ledger.append(
      {
        vehicleId: sale.vehicle_id,
        entryType: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
        amount: row.amount.negated(),
        vehicleSaleId: sale.id,
        reversalOfId: row.id,
        costCategory: row.cost_category ?? undefined,
        postingDate: takenBackAt,
        notes: 'Reversed by full credit note (AUT-4605)',
      },
      tx,
    );
  }
  // A bill comes back with its gross difference, a late cost (it has a category) with its amount.
  const lateCosts = rows.filter((row) => row.cost_category);
  return [
    ...bills.map((bill) => bill.difference),
    ...lateCosts.map((row) => row.amount),
  ].reduce((sum, value) => sum.add(value), new Prisma.Decimal(0));
}
