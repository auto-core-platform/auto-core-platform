import { ConflictException } from '@nestjs/common';
import { Prisma, VehicleAcquisitionKind } from '@prisma/client';
import { billKey } from './vehicle-payable.helpers.js';

export const VEHICLE_PURCHASE_SETTLED_CODE =
  'PURCHASE_INVOICE_VEHICLE_PURCHASE_SETTLED';

/**
 * AUT-4417: a car purchase that is already paid or exported must not be owed and booked a
 * second time as a supplier bill. Touch-locks the matching purchases, so a payment running
 * at the same time is seen.
 */
export async function assertNotSettledVehiclePurchase(
  tx: Prisma.TransactionClient,
  tenantId: string,
  bill: { vendor_id: string; vendor_invoice_number: string },
  /** AUT-4881: purchases a line of the bill names, whatever number the seller invoice had. */
  linkedIds: readonly string[] = [],
): Promise<void> {
  // Bills belong to the tenant, so the purchases of every site count.
  const sites = await tx.site.findMany({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  const siteIds = sites.map((site) => site.id);
  const purchases = await tx.vehiclePurchase.findMany({
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      vendor_id: bill.vendor_id,
      acquisition_kind: VehicleAcquisitionKind.DIRECT,
      payable_due_date: { not: null },
      payable_cancelled_at: null,
      OR: [
        { seller_invoice_number: { not: null } },
        { supplier_bill: { isNot: null } },
        { id: { in: [...linkedIds] } },
      ],
    },
    select: {
      id: true,
      seller_invoice_number: true,
      supplier_bill: { select: { invoice_number: true } },
    },
  });
  if (purchases.length === 0) return;
  const wanted = billKey(bill.vendor_id, bill.vendor_invoice_number);
  const ids = purchases
    .filter(
      (purchase) =>
        linkedIds.includes(purchase.id) ||
        [
          purchase.seller_invoice_number,
          purchase.supplier_bill?.invoice_number,
        ].some(
          (number) => number && billKey(bill.vendor_id, number) === wanted,
        ),
    )
    .map((purchase) => purchase.id);
  if (ids.length === 0) return;
  await tx.vehiclePurchase.updateMany({
    where: { id: { in: ids }, tenant_id: tenantId },
    data: { updatedAt: new Date() },
  });
  const settled = await tx.vehiclePurchase.findFirst({
    where: {
      id: { in: ids },
      tenant_id: tenantId,
      site_id: { in: siteIds },
      OR: [
        { export_booked_at: { not: null } },
        // AUT-4605: an entered bill owes and books its difference with the purchase.
        { supplier_bill: { isNot: null } },
        { payments: { some: { cancelled_at: null } } },
      ],
    },
    select: { purchase_number: true },
  });
  if (settled) {
    throw new ConflictException({
      code: VEHICLE_PURCHASE_SETTLED_CODE,
      message: `This seller invoice is vehicle purchase ${settled.purchase_number}, which is already paid, exported or has its bill entered.`,
      purchaseNumber: settled.purchase_number,
    });
  }
}
