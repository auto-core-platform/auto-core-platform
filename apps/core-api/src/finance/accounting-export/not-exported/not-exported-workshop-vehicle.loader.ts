import { VehicleLedgerEntryType } from '@prisma/client';
import { calendarDateInTimeZone } from '../../../sales/helpers/invoice-number.helpers.js';
import { buildExportInstantFilter } from '../accounting-export-period.js';
import type { NotExportedItem } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';

/** Finished work the dealership pays itself. ACP holds no value for it yet (AUT-4379). */
export async function loadInternalWorkItems({
  prisma,
  tenantId,
  siteIds,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const tasks = await prisma.workshopTask.findMany({
    where: {
      tenant_id: tenantId,
      cost_bearer: 'INTERNAL',
      status: 'DONE',
      status_changed_at: buildExportInstantFilter(dateFrom, dateTo),
      workshop_order: {
        site_id: { in: siteIds },
        // Stock preparation is listed as preparation cost of the car.
        purpose: 'CUSTOMER_REPAIR',
        status: { not: 'CANCELLED' },
      },
    },
    select: {
      id: true,
      title: true,
      status_changed_at: true,
      workshop_order: {
        select: { id: true, order_number: true, site_id: true },
      },
    },
    orderBy: [{ status_changed_at: 'asc' }, { id: 'asc' }],
  });
  return tasks.map((task) => ({
    id: task.id,
    kind: 'INTERNAL_WORK',
    date: calendarDateInTimeZone(task.status_changed_at),
    siteId: task.workshop_order.site_id,
    reference: `${task.workshop_order.order_number} ${task.title}`,
    party: null,
    quantity: null,
    amount: null,
    discount: null,
    href: `/workshop/orders/${task.workshop_order.id}`,
  }));
}

/**
 * Preparation cost and the cost of sold cars from the vehicle ledger. ADJUSTMENT rows of a sale take-back or of the
 * opening import carry old values back into stock, so only manually booked cost counts.
 */
export async function loadVehicleItems({
  prisma,
  tenantId,
  siteIds,
  dateFrom,
  dateTo,
}: NotExportedScope): Promise<NotExportedItem[]> {
  const entries = await prisma.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      posting_date: buildExportInstantFilter(dateFrom, dateTo),
      OR: [
        {
          entry_type: {
            in: [
              VehicleLedgerEntryType.WORKSHOP_COST,
              VehicleLedgerEntryType.SALE,
            ],
          },
        },
        {
          entry_type: VehicleLedgerEntryType.ADJUSTMENT,
          vehicle_sale_id: null,
          vehicle_purchase_id: null,
        },
      ],
    },
    select: {
      id: true,
      entry_type: true,
      amount: true,
      posting_date: true,
      reversal_of_id: true,
      vehicle_id: true,
      vehicle: {
        select: { make: true, model: true, vin: true, site_id: true },
      },
      vehicle_sale: {
        select: { site_id: true, sale_number: true, cost_basis_snapshot: true },
      },
      workshop_order: { select: { site_id: true } },
    },
    orderBy: [{ posting_date: 'asc' }, { id: 'asc' }],
  });
  const own = new Set(siteIds);
  return entries.flatMap((entry) => {
    const sold = entry.entry_type === VehicleLedgerEntryType.SALE;
    const siteId =
      entry.vehicle_sale?.site_id ??
      entry.workshop_order?.site_id ??
      entry.vehicle.site_id;
    if (!siteId || !own.has(siteId)) return [];
    const { make, model, vin } = entry.vehicle;
    const cost = entry.vehicle_sale?.cost_basis_snapshot ?? null;
    // The SALE row holds the price; the books need what the car had cost.
    const amount = sold
      ? entry.reversal_of_id
        ? cost?.neg()
        : cost
      : entry.amount;
    return [
      {
        id: entry.id,
        kind: sold ? 'VEHICLE_COST_OF_SALE' : 'VEHICLE_PREPARATION_COST',
        date: calendarDateInTimeZone(entry.posting_date),
        siteId,
        reference: [entry.vehicle_sale?.sale_number, make, model, vin]
          .filter(Boolean)
          .join(' '),
        party: null,
        quantity: null,
        amount: amount?.toFixed(2) ?? null,
        discount: null,
        href: `/vehicle-stock/${entry.vehicle_id}`,
      } satisfies NotExportedItem,
    ];
  });
}
