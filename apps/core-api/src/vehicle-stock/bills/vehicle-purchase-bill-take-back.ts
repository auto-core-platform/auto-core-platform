import { Prisma, VehicleLedgerEntryType } from '@prisma/client';
import type { VehicleLedgerService } from '../vehicle-ledger.service.js';

/**
 * AUT-4605, AUT-3589: a sale with a supplier bill or a late cost entered afterwards is taken back. Its
 * result corrections are reversed, and both amounts belong to the cost of the car again. They stay
 * apart: only the bill difference is purchase price, which alone lowers the margin VAT.
 */
export async function reverseSaleCorrections(
  tx: Prisma.TransactionClient,
  ledger: Pick<VehicleLedgerService, 'append'>,
  input: {
    tenantId: string;
    sale: { id: string; vehicle_id: string };
    takenBackAt: Date;
  },
): Promise<{
  billDifference: Prisma.Decimal;
  lateCost: Prisma.Decimal;
}> {
  const { tenantId, sale, takenBackAt } = input;
  const bills = await tx.vehiclePurchaseBill.findMany({
    where: { tenant_id: tenantId, vehicle_sale_id: sale.id },
    select: { difference: true },
  });
  const { COST_OF_SALE_CORRECTION, PURCHASE_CORRECTION } =
    VehicleLedgerEntryType;
  const entries = await tx.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_sale_id: sale.id,
      entry_type: { in: [COST_OF_SALE_CORRECTION, PURCHASE_CORRECTION] },
      reversal_of_id: null,
    },
    select: { id: true, entry_type: true, amount: true, cost_category: true },
  });
  // AUT-4881: the difference of a supplier bill; the rows of a cancelled bill sum up to zero.
  const isBillRow = (row: (typeof entries)[number]) =>
    row.entry_type === PURCHASE_CORRECTION;
  const billRows = entries.filter(isBillRow);
  const rows = entries.filter((row) => !isBillRow(row));
  for (const row of rows) {
    await ledger.append(
      {
        vehicleId: sale.vehicle_id,
        entryType: COST_OF_SALE_CORRECTION,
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
  const total = (values: Prisma.Decimal[]) =>
    values.reduce((sum, value) => sum.add(value), new Prisma.Decimal(0));
  return {
    billDifference: total([
      ...bills.map((bill) => bill.difference),
      ...billRows.map((row) => row.amount),
    ]),
    // A late cost has a category; the correction row of a bill has none.
    lateCost: total(
      rows.filter((row) => row.cost_category).map((row) => row.amount),
    ),
  };
}
