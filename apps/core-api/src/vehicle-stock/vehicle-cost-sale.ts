import {
  Prisma,
  VehicleLedgerEntryType,
  VehicleSaleStatus,
} from '@prisma/client';

/**
 * AUT-3589: the invoiced sale of this site that took the car out of stock and that a late cost belongs
 * to. Null when the car was taken back or bought again since.
 */
export async function findSaleForLateCost(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleId: string,
): Promise<{ id: string; soldAt: Date } | null> {
  const latest = await tx.vehicleLedgerEntry.findFirst({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      reversal_of_id: null,
      OR: [
        { entry_type: VehicleLedgerEntryType.SALE },
        {
          entry_type: VehicleLedgerEntryType.PURCHASE,
          vehicle_purchase_id: { not: null },
          amount: { gte: 0 },
        },
      ],
    },
    select: {
      entry_type: true,
      createdAt: true,
      vehicle_sale: { select: { id: true, status: true, site_id: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const sale = latest?.vehicle_sale;
  if (
    latest?.entry_type !== VehicleLedgerEntryType.SALE ||
    sale?.status !== VehicleSaleStatus.INVOICED ||
    sale.site_id !== siteId
  ) {
    return null;
  }
  return { id: sale.id, soldAt: latest.createdAt };
}
