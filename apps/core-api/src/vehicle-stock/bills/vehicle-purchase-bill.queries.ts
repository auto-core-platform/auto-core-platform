import {
  Prisma,
  VehicleLedgerEntryType,
  VehicleSaleStatus,
} from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';

type Db = Prisma.TransactionClient | PrismaService;

export const BILL_PURCHASE_INCLUDE = {
  vendor: { select: { name: true } },
  customer: {
    select: {
      type: true,
      first_name: true,
      last_name: true,
      company_name: true,
    },
  },
  vehicle: { select: { site_id: true, vin: true, make: true, model: true } },
  supplier_bill: { select: { id: true } },
} satisfies Prisma.VehiclePurchaseInclude;

export type BillPurchase = Prisma.VehiclePurchaseGetPayload<{
  include: typeof BILL_PURCHASE_INCLUDE;
}>;

/**
 * The invoiced sale that sold the car out of the stock cycle this purchase opened: the first one
 * before the car was bought again. A sale taken back no longer counts.
 */
export async function findSaleOfPurchase(
  db: Db,
  tenantId: string,
  vehicleId: string,
  purchaseId: string,
) {
  const entries = await db.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      reversal_of_id: null,
      entry_type: {
        in: [VehicleLedgerEntryType.PURCHASE, VehicleLedgerEntryType.SALE],
      },
    },
    select: {
      entry_type: true,
      createdAt: true,
      vehicle_purchase_id: true,
      vehicle_sale: {
        select: {
          id: true,
          status: true,
          invoice: { select: { tax_mode: true } },
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const received = entries.find(
    (entry) =>
      entry.entry_type === VehicleLedgerEntryType.PURCHASE &&
      entry.vehicle_purchase_id === purchaseId,
  );
  if (!received) return { receivedAt: null, sale: null };
  for (const entry of entries.slice(entries.indexOf(received) + 1)) {
    // A later intake: everything after it belongs to another purchase.
    if (entry.vehicle_purchase_id !== null) break;
    if (
      entry.entry_type === VehicleLedgerEntryType.SALE &&
      entry.vehicle_sale?.status === VehicleSaleStatus.INVOICED
    ) {
      return {
        receivedAt: received.createdAt,
        sale: {
          id: entry.vehicle_sale.id,
          taxMode: entry.vehicle_sale.invoice?.tax_mode ?? null,
          soldAt: entry.createdAt,
        },
      };
    }
  }
  return { receivedAt: received.createdAt, sale: null };
}
