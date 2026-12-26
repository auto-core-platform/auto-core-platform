import { Prisma, VehicleLedgerEntryType } from '@prisma/client';
import { withoutReversed } from './vehicle-ledger-reversed.js';
import type { VehicleLedgerService } from './vehicle-ledger.service.js';

/**
 * AUT-4528: preparation cost of a cancelled stock cycle gets its own counter booking, so the accounting
 * export takes it off the stock account again. It is not carried into a new purchase.
 */
export async function postCostCounterEntries(
  tx: Prisma.TransactionClient,
  ledger: Pick<VehicleLedgerService, 'append'>,
  cycle: {
    tenantId: string;
    vehicleId: string;
    /** When the cancelled purchase was received: older rows belong to an earlier cycle. */
    bookedSince: Date;
    reason: string;
  },
): Promise<void> {
  const costs = await tx.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: cycle.tenantId,
      vehicle_id: cycle.vehicleId,
      createdAt: { gte: cycle.bookedSince },
      vehicle_purchase_id: null,
      vehicle_sale_id: null,
      reversal_of_id: null,
      OR: [
        { entry_type: VehicleLedgerEntryType.WORKSHOP_COST },
        {
          entry_type: VehicleLedgerEntryType.ADJUSTMENT,
          cost_category: { not: null },
        },
      ],
    },
    select: {
      id: true,
      amount: true,
      entry_type: true,
      cost_category: true,
      supplier: true,
      document_reference: true,
      workshop_order_id: true,
    },
  });
  for (const cost of await withoutReversed(tx, cycle.tenantId, costs)) {
    await ledger.append(
      {
        vehicleId: cycle.vehicleId,
        entryType: cost.entry_type,
        amount: cost.amount.negated(),
        reversalOfId: cost.id,
        workshopOrderId: cost.workshop_order_id ?? undefined,
        costCategory: cost.cost_category ?? undefined,
        supplier: cost.supplier ?? undefined,
        documentReference: cost.document_reference ?? undefined,
        notes: cycle.reason,
      },
      tx,
    );
  }
}
